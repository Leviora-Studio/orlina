// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import type { User } from "@/lib/db/schema";
import { isArchiveReader } from "@/lib/archive-access";
import { systemUserId } from "@/lib/system-user";

/**
 * Profilbilder sind nur für Personen abrufbar, die mit dem Konto etwas teilen: dieselbe aktive
 * Gruppe oder eine aktive, nicht archivierte Ressource (Board, Inventar, Finanzübersicht,
 * Sitzungsbereich, Kassenbuch, Beschlussregister).
 *
 * Schutz vor Selbstfreigabe-Umgehung: Persönlich erstellte Ressourcen, auf die jemand einseitig
 * beliebige Konten freigeben oder Eigentümerschaft übertragen könnte, reichen allein nicht — dort
 * zählt erst eigene Beteiligung der Zielperson (oder bei nicht übertragbarem Eigentum eine fremde
 * Ressource). Gelöschte Ressourcen, archivierte Jahre ohne Archivfreigabe, alte Leihboard-Freigaben
 * und ausgeblendete Kartenfelder (`creator`/`assignee`) bleiben ausgeschlossen.
 */
export async function canViewAvatar(viewer: User, targetId: number): Promise<boolean> {
  if (viewer.id === targetId || viewer.role === "admin") return true;
  const v = viewer.id, t = targetId;
  const archiveReader = await isArchiveReader(viewer);
  const sysId = await systemUserId();
  const result = await db.execute<{ allowed: boolean }>(sql`
    with
      vg as (select ug.group_id from user_groups ug join groups g on g.id = ug.group_id and g.deleted_at is null where ug.user_id = ${v}),
      tg as (select ug.group_id from user_groups ug join groups g on g.id = ug.group_id and g.deleted_at is null where ug.user_id = ${t}),
      vb as (
        select b.id, b.owner_id, b.inventory_board_id
        from boards b
        where b.deleted_at is null
          and (${archiveReader} or b.fiscal_year_id is null or not exists (select 1 from fiscal_years fy where fy.id = b.fiscal_year_id and fy.archived_at is not null))
          and (
            (b.inventory_board_id is null and (
              b.owner_id = ${v}
              or exists (select 1 from board_owners o where o.board_id = b.id and o.user_id = ${v})
              or exists (select 1 from board_access a where a.board_id = b.id and (a.user_id = ${v} or a.group_id in (select group_id from vg)))
            ))
            or (b.inventory_board_id is not null and exists (
              select 1 from inventory_boards i where i.id = b.inventory_board_id and i.deleted_at is null and (
                i.owner_id = ${v}
                or exists (select 1 from inventory_board_owners o where o.board_id = i.id and o.user_id = ${v})
                or exists (select 1 from inventory_board_access a where a.board_id = i.id and (a.user_id = ${v} or a.group_id in (select group_id from vg)))
              )
            ))
          )
      )
    select (
      exists (select 1 from vg where group_id in (select group_id from tg))
      or exists (select 1 from vb b where (
        -- Haushaltsjahres-Boards (Systemeigentum; delegierte Verwalter/Eigentümer können selbst freigeben und bleiben ausgeschlossen):
        (b.owner_id = ${sysId} and b.inventory_board_id is null
          and not exists (select 1 from board_managers bm where bm.board_id = b.id and bm.user_id = ${v})
          and not exists (select 1 from board_owners bo where bo.board_id = b.id and bo.user_id = ${v})
          and (
          exists (select 1 from board_owners o where o.board_id = b.id and o.user_id = ${t})
          or exists (select 1 from board_access a where a.board_id = b.id and (a.user_id = ${t} or a.group_id in (select group_id from tg)))
          or (exists (select 1 from board_card_fields f where f.board_id = b.id and f.field_key = 'creator' and f.visible)
            and exists (select 1 from cards c where c.board_id = b.id and c.deleted_at is null and c.creator_user_id = ${t}))
          or (exists (select 1 from board_card_fields f where f.board_id = b.id and f.field_key = 'assignee' and f.visible)
            and exists (select 1 from card_assignees ca join cards c on c.id = ca.card_id where c.board_id = b.id and c.deleted_at is null and ca.user_id = ${t}))
        ))
        -- Alle Boards (auch persönliche und Leih-Systemboards): echte, nicht durch Dritte fälschbare Beteiligung.
        or exists (select 1 from card_comments cc join cards c on c.id = cc.card_id where c.board_id = b.id and c.deleted_at is null and cc.user_id = ${t})
        or exists (select 1 from card_activity act join cards c on c.id = act.card_id
          where c.board_id = b.id and c.deleted_at is null and act.user_id = ${t}
            and (act.type <> 'assignee' or exists (select 1 from board_card_fields f where f.board_id = b.id and f.field_key = 'assignee' and f.visible))
            and (act.type <> 'deadline' or exists (select 1 from board_card_fields f where f.board_id = b.id and f.field_key = 'deadline' and f.visible)))
      ))
      or exists (select 1 from inventory_boards i where i.deleted_at is null and (
        i.owner_id = ${v} or i.id in (select board_id from inventory_board_owners where user_id = ${v})
          or i.id in (select board_id from inventory_board_access where user_id = ${v} or group_id in (select group_id from vg)))
        and (
          exists (select 1 from inventory_items it where it.board_id = i.id and it.creator_user_id = ${t})
          or exists (select 1 from inventory_loans l join inventory_items it on it.id = l.item_id where it.board_id = i.id and l.created_by = ${t})
          or exists (select 1 from inventory_defects d join inventory_items it on it.id = d.item_id where it.board_id = i.id and d.created_by = ${t})
          or exists (select 1 from inventory_attachments a join inventory_items it on it.id = a.item_id where it.board_id = i.id and a.uploaded_by = ${t})
        ))
      or exists (select 1 from finance_boards f where f.deleted_at is null
        and f.owner_id = ${sysId}
        and (${archiveReader} or f.account_id is null or f.year is null or not exists (
          select 1 from fiscal_years fy join fiscal_year_accounts fya on fya.fiscal_year_id = fy.id
          where fy.year = f.year and fy.archived_at is not null and fya.account_id = f.account_id))
        and (f.id in (select board_id from finance_board_owners where user_id = ${v})
          or f.id in (select finance_board_id from finance_board_access where user_id = ${v} or group_id in (select group_id from vg)))
        and (f.id in (select board_id from finance_board_owners where user_id = ${t})
          or f.id in (select finance_board_id from finance_board_access where user_id = ${t} or group_id in (select group_id from tg))))
      or exists (select 1 from meeting_areas m where m.deleted_at is null
        and (m.owner_id = ${v} or m.id in (select area_id from meeting_area_access where user_id = ${v} or group_id in (select group_id from vg)))
        and (
          (m.owner_id <> ${v} and not exists (select 1 from meeting_area_managers mm where mm.area_id = m.id and mm.user_id = ${v})
            and (m.owner_id = ${t} or m.id in (select area_id from meeting_area_access where user_id = ${t} or group_id in (select group_id from tg))))
          or exists (select 1 from meetings mt where mt.area_id = m.id and mt.deleted_at is null and mt.owner_id = ${t})
          or exists (select 1 from meeting_topics tp join meetings mt on mt.id = tp.meeting_id where mt.area_id = m.id and mt.deleted_at is null and tp.deleted_at is null and tp.created_by = ${t} and ((not tp.confidential and (tp.parent_id is null or not exists (select 1 from meeting_topics pt where pt.id = tp.parent_id and pt.confidential))) or m.owner_id = ${v}))
          or exists (select 1 from meeting_documents md join meeting_topics tp on tp.id = md.topic_id join meetings mt on mt.id = tp.meeting_id where mt.area_id = m.id and mt.deleted_at is null and tp.deleted_at is null and md.uploaded_by = ${t} and ((not tp.confidential and (tp.parent_id is null or not exists (select 1 from meeting_topics pt where pt.id = tp.parent_id and pt.confidential))) or m.owner_id = ${v}))
        ))
      or exists (select 1 from cashbooks k where k.deleted_at is null
        and (${archiveReader} or k.account_id is null or not exists (
          select 1 from fiscal_years fy join fiscal_year_accounts fya on fya.fiscal_year_id = fy.id
          where fy.year = k.year and fy.archived_at is not null and fya.account_id = k.account_id))
        and (k.owner_id = ${v} or k.id in (select cashbook_id from cashbook_access where (k.closed_at is null or access_level <> 'office') and (user_id = ${v} or group_id in (select group_id from vg))))
        and (
          ((k.owner_id = ${sysId} or k.owner_id <> ${v}) and (k.owner_id = ${t} or k.id in (select cashbook_id from cashbook_access where (k.closed_at is null or access_level <> 'office') and (user_id = ${t} or group_id in (select group_id from tg)))))
          or exists (select 1 from cashbook_entries ce where ce.cashbook_id = k.id and (ce.creator_id = ${t} or (ce.second_signer_id = ${t} and ce.second_signed_at is not null)))
          or exists (select 1 from cashbook_activity ca where ca.cashbook_id = k.id and ca.user_id = ${t})
        ))
      or exists (select 1 from resolution_registers rr
        join resolution_register_access rv on rv.register_id = rr.id
        where rr.deleted_at is null and (rv.user_id = ${v} or rv.group_id in (select group_id from vg))
          and exists (select 1 from resolution_register_access rt where rt.register_id = rr.id and (rt.user_id = ${t} or rt.group_id in (select group_id from tg))))
    ) as allowed`);
  return result.rows[0]?.allowed === true;
}

/** Teilmenge der Ziel-IDs, deren Profilbild `viewer` abrufen darf (verhindert hasAvatar-Existenzorakel). */
export async function viewableAvatarIds(viewer: User, targetIds: Iterable<number>): Promise<Set<number>> {
  const unique = [...new Set(targetIds)];
  if (!unique.length) return new Set();
  if (viewer.role === "admin") return new Set(unique);
  const allowed = new Set<number>();
  await Promise.all(unique.map(async (id) => {
    if (await canViewAvatar(viewer, id)) allowed.add(id);
  }));
  return allowed;
}
