// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Beschlussregister: Admin-Einrichtung, Freigaben, Nummernvergabe, Beschlüsse, Gültigkeit,
// öffentliche Auswahl, Sitzungsverknüpfung, Papierkorb und Domain-Umleitungen.
// Nur gegen eine isolierte, migrierte Testdatenbank.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { accessibleRegisters, registerLevel, requireRegister, resolutionsPublic } from "../lib/resolutions/access";
import { addRegisterAccess, createRegister, createResolution, reinstateResolution, repealResolution, setResolutionsPublic, updateRegisterNumbering, updateResolution } from "../lib/resolutions/service";
import { getPublicResolution, listResolutions, parseResolutionFilters, resolutionState } from "../lib/resolutions/query";
import { formatResolutionNumber, parseNumbering } from "../lib/resolutions/numbering";
import { planResolutionHostRedirect, portalHref, resolutionsHref } from "../lib/resolutions/hosts";
import { getResolutionForUser } from "../lib/resolutions/detail";
import { moveToTrash, purgeTrashEntry, restoreTrashEntry } from "../lib/trash";

after(() => pool.end());

const input = (overrides: Record<string, unknown> = {}) => ({
  title: "Anschaffung Musikanlage", body: "Der Studierendenrat beschließt die Anschaffung einer Musikanlage.", decidedOn: "2026-05-12",
  meeting: "", meetingLabel: "", votesYes: "9", votesNo: "1", votesAbstain: "2", effectiveFrom: "", isPublic: "on", internalNote: "", ...overrides,
});

test("numbering format and host planning are pure and predictable", () => {
  assert.equal(formatResolutionNumber({ prefix: "Beschluss", separator: "-", padding: 4, code: "KÖT" }, 7), "Beschluss-0007-KÖT");
  assert.equal(formatResolutionNumber({ prefix: "", separator: "/", padding: 0, code: "" }, 12), "12");
  assert.equal(parseNumbering({ prefix: "B", separator: "-", padding: "13", code: "", next: "1" }).ok, false);
  assert.equal(parseNumbering({ prefix: "B", separator: "-", padding: "4", code: "", next: "0" }).ok, false);
  const env = { ...process.env };
  try {
    delete process.env.RESOLUTIONS_BASE_URL;
    assert.equal(resolutionsHref(), "/beschlussregister");
    assert.equal(portalHref("/"), "/");
    assert.equal(planResolutionHostRedirect("antrag.example.org", "/beschlussregister", ""), null);
    process.env.RESOLUTIONS_BASE_URL = "https://beschluesse.example.org";
    process.env.PUBLIC_BASE_URL = "https://antrag.example.org";
    assert.equal(resolutionsHref("/5"), "https://beschluesse.example.org/beschlussregister/5");
    assert.equal(portalHref("/"), "https://antrag.example.org/");
    assert.equal(planResolutionHostRedirect("beschluesse.example.org", "/", ""), "https://beschluesse.example.org/beschlussregister");
    assert.equal(planResolutionHostRedirect("beschluesse.example.org", "/status/abc", "?x=1"), "https://antrag.example.org/status/abc?x=1");
    assert.equal(planResolutionHostRedirect("beschluesse.example.org", "/beschlussregister", ""), null);
    assert.equal(planResolutionHostRedirect("antrag.example.org", "/beschlussregister/3", "?q=a"), "https://beschluesse.example.org/beschlussregister/3?q=a");
    assert.equal(planResolutionHostRedirect("antrag.example.org", "/", ""), null);
    assert.equal(planResolutionHostRedirect("orlina.example.org", "/beschlussregister", ""), null);
  } finally {
    process.env = env;
  }
});

test("resolution register: admin setup, grants, numbering, validity, public view and recycle bin", { timeout: 120_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID().slice(0, 8);
  const [admin] = await db.insert(s.users).values({ username: `res-admin-${suffix}`, role: "admin" }).returning();
  const [writer] = await db.insert(s.users).values({ username: `res-writer-${suffix}`, role: "user" }).returning();
  const [reader] = await db.insert(s.users).values({ username: `res-reader-${suffix}`, role: "user" }).returning();
  const [outsider] = await db.insert(s.users).values({ username: `res-out-${suffix}`, role: "user" }).returning();
  const [group] = await db.insert(s.groups).values({ name: `Res Gruppe ${suffix}` }).returning();
  await db.insert(s.userGroups).values({ userId: writer.id, groupId: group.id });
  const [settingsBefore] = await db.select().from(s.resolutionSettings);

  try {
    // Nur Admins richten ein.
    await assert.rejects(createRegister(writer, { name: `X ${suffix}`, description: "", numbering: { prefix: "", separator: "-", padding: "4", code: "", next: "1" } }), /Administrationskonten/);
    await assert.rejects(setResolutionsPublic(admin, true, "falsch"), /ÖFFENTLICH/);
    await setResolutionsPublic(admin, true, "ÖFFENTLICH");
    assert.equal(await resolutionsPublic(), true);

    const kot = await createRegister(admin, { name: `Köthen ${suffix}`, description: "Standort", numbering: { prefix: "Beschluss", separator: "-", padding: "4", code: "KÖT", next: "1" } });
    const stura = await createRegister(admin, { name: `StuRa ${suffix}`, description: "", numbering: { prefix: "Beschluss", separator: "-", padding: "4", code: "", next: "1" } });
    await assert.rejects(createRegister(admin, { name: `Köthen ${suffix}`, description: "", numbering: { prefix: "", separator: "-", padding: "4", code: "", next: "1" } }), /bereits ein Unterregister/);

    await addRegisterAccess(admin, kot, { groupId: String(group.id) }, "write");
    await addRegisterAccess(admin, kot, { userId: String(writer.id) }, "read"); // Gruppenschreibrecht gewinnt
    await addRegisterAccess(admin, kot, { userId: String(reader.id) }, "read");
    await assert.rejects(addRegisterAccess(writer, kot, { userId: String(outsider.id) }, "write"), /Administrationskonten/);

    const kotRegister = (await requireRegister(admin, kot)).register;
    assert.equal(await registerLevel(writer, kotRegister), "write");
    assert.equal(await registerLevel(reader, kotRegister), "read");
    assert.equal(await registerLevel(outsider, kotRegister), null);
    assert.deepEqual((await accessibleRegisters(writer)).map((r) => r.id), [kot]);
    assert.equal((await accessibleRegisters(outsider)).length, 0);

    // Beschlüsse anlegen: fortlaufende Nummern, nur mit Schreibrecht.
    await assert.rejects(createResolution(reader, kot, input()), /Kein Zugriff/);
    await assert.rejects(createResolution(writer, stura, input()), /Kein Zugriff/);
    await assert.rejects(createResolution(writer, kot, input({ body: "  " })), /Beschlusstext/);
    await assert.rejects(createResolution(writer, kot, input({ decidedOn: "2026-02-30" })), /gültiges Datum/);
    await assert.rejects(createResolution(writer, kot, input({ meeting: "custom", meetingLabel: "" })), /eigene Angabe/);
    const first = await createResolution(writer, kot, input({ meeting: "custom", meetingLabel: "5. Sitzung, 12.05.2026" }));
    assert.equal(first.number, "Beschluss-0001-KÖT");
    const second = await createResolution(writer, kot, input({ title: "Personalangelegenheit", isPublic: "", internalNote: "Vertraulich" }));
    assert.equal(second.number, "Beschluss-0002-KÖT");
    const parallel = await Promise.all([createResolution(writer, kot, input({ title: "P1" })), createResolution(writer, kot, input({ title: "P2" }))]);
    assert.deepEqual(parallel.map((r) => r.number).sort(), ["Beschluss-0003-KÖT", "Beschluss-0004-KÖT"]);
    const other = await createResolution(admin, stura, input({ title: "Satzungsänderung", decidedOn: "2025-11-03" }));
    assert.equal(other.number, "Beschluss-0001");

    // Nummernformat ändern: gilt ab dem nächsten Beschluss, belegte Nummern werden übersprungen.
    const register = (await requireRegister(admin, kot)).register;
    await assert.rejects(updateRegisterNumbering(writer, kot, { prefix: "B", separator: "/", padding: "3", code: "", next: "1" }, register.revision), /Administrationskonten/);
    await updateRegisterNumbering(admin, kot, { prefix: "Beschluss", separator: "-", padding: "4", code: "KÖT", next: "2" }, register.revision);
    const skipped = await createResolution(writer, kot, input({ title: "Nach Zurücksetzen" }));
    assert.equal(skipped.number, "Beschluss-0005-KÖT");
    const [firstRow] = await db.select().from(s.resolutions).where(eq(s.resolutions.id, first.id));
    assert.equal(firstRow.number, "Beschluss-0001-KÖT");
    await assert.rejects(db.update(s.resolutions).set({ number: "X" }).where(eq(s.resolutions.id, first.id)), (error: Error & { cause?: Error }) => /nicht geändert/.test(`${error.message} ${error.cause?.message}`));

    // Bearbeiten mit Revision; Sitzung aus der Auswahl nur mit Lesezugriff.
    const [area] = await db.insert(s.meetingAreas).values({ name: `Bereich ${suffix}`, ownerId: admin.id }).returning();
    const [meeting] = await db.insert(s.meetings).values({ areaId: area.id, ownerId: admin.id, title: "7. Sitzung", committee: area.name, startsAt: new Date("2026-06-02T16:00:00Z") }).returning();
    await assert.rejects(updateResolution(writer, first.id, input({ meeting: String(meeting.id) }), firstRow.revision), /keinen Zugriff/);
    await updateResolution(admin, first.id, input({ meeting: String(meeting.id) }), firstRow.revision);
    const [linked] = await db.select().from(s.resolutions).where(eq(s.resolutions.id, first.id));
    assert.equal(linked.meetingId, meeting.id);
    assert.equal(linked.meetingLabel, `Bereich ${suffix} · 7. Sitzung · 02.06.2026`);
    await assert.rejects(updateResolution(writer, first.id, input(), firstRow.revision), /zwischenzeitlich geändert/);
    // Unveränderte, für den Schreibenden unzugängliche Sitzung bleibt erhalten.
    await updateResolution(writer, first.id, input({ meeting: String(meeting.id), title: "Musikanlage (geändert)" }), linked.revision);
    const [kept] = await db.select().from(s.resolutions).where(eq(s.resolutions.id, first.id));
    assert.equal(kept.meetingId, meeting.id);
    assert.equal(kept.title, "Musikanlage (geändert)");

    // Gültigkeit: Datum vom Nutzer, Zukunft bleibt in Kraft.
    await assert.rejects(repealResolution(writer, first.id, { repealedOn: "", note: "" }, kept.revision), /Datum/);
    await repealResolution(writer, first.id, { repealedOn: "2026-07-01", note: "Aufgehoben durch Beschluss-0005-KÖT" }, kept.revision);
    const [repealed] = await db.select().from(s.resolutions).where(eq(s.resolutions.id, first.id));
    assert.equal(resolutionState(repealed, "2026-08-01"), "repealed");
    assert.equal(resolutionState(repealed, "2026-06-15"), "expiring");
    assert.equal(resolutionState({ effectiveFrom: "2026-09-01", repealedOn: null }, "2026-08-01"), "upcoming");
    await assert.rejects(repealResolution(reader, first.id, { repealedOn: "2026-07-01", note: "" }, repealed.revision), /Kein Schreibzugriff/);
    // „In Kraft ab“ darf auch beim Bearbeiten nicht hinter „Außer Kraft ab“ liegen.
    await assert.rejects(updateResolution(writer, first.id, input({ meeting: String(meeting.id), title: "Musikanlage (geändert)", effectiveFrom: "2026-08-01" }), repealed.revision), /nach dem Datum „Außer Kraft ab“/);

    // Öffentliche Auswahl: nur öffentliche Beschlüsse; Filter und Suche.
    const ids = [kot, stura];
    const scope = { registerIds: ids, publicOnly: true };
    const all = await listResolutions(scope, parseResolutionFilters({ status: "all" }, ids));
    const visibleIds = all.rows.map((row) => row.id);
    assert.ok(visibleIds.includes(first.id) && visibleIds.includes(other.id));
    assert.ok(!visibleIds.includes(second.id), "nicht öffentliche Beschlüsse bleiben intern");
    const repealedOnly = await listResolutions(scope, parseResolutionFilters({ status: "repealed" }, ids));
    const today = new Date().toISOString().slice(0, 10);
    assert.equal(repealedOnly.rows.some((row) => row.id === first.id), today >= "2026-07-01");
    const onlyStura = await listResolutions(scope, parseResolutionFilters({ status: "all", rf: "1", r: String(stura) }, ids));
    assert.deepEqual(onlyStura.rows.map((row) => row.id), [other.id]);
    const none = await listResolutions(scope, parseResolutionFilters({ rf: "1" }, ids));
    assert.equal(none.total, 0);
    const search = await listResolutions(scope, parseResolutionFilters({ status: "all", q: "Satzung" }, ids));
    assert.deepEqual(search.rows.map((row) => row.id), [other.id]);
    const year = await listResolutions(scope, parseResolutionFilters({ status: "all", jahr: "2025" }, ids));
    assert.deepEqual(year.rows.map((row) => row.id), [other.id]);
    const internal = await listResolutions({ registerIds: [kot], publicOnly: false }, parseResolutionFilters({ status: "all", sichtbarkeit: "internal" }, [kot]));
    assert.deepEqual(internal.rows.map((row) => row.id), [second.id]);
    // Internes Gesamtregister: öffentliche aller Register plus nicht öffentliche der lesbaren Register.
    const totalFor = async (user: s.User) => {
      const scopeFor = { registerIds: ids, publicOnly: true, internalRegisterIds: (await accessibleRegisters(user)).map((r) => r.id) };
      return (await listResolutions(scopeFor, parseResolutionFilters({ status: "all" }, ids))).rows.map((row) => row.id);
    };
    assert.ok((await totalFor(reader)).includes(second.id), "Lesende sehen nicht öffentliche Beschlüsse ihres Unterregisters");
    assert.ok((await totalFor(reader)).includes(other.id));
    assert.ok(!(await totalFor(outsider)).includes(second.id), "ohne Freigabe nur öffentliche Beschlüsse");
    assert.ok((await totalFor(outsider)).includes(first.id));
    const readerInternalOnly = await listResolutions({ registerIds: ids, publicOnly: true, internalRegisterIds: [kot] }, parseResolutionFilters({ status: "all", sichtbarkeit: "internal" }, ids));
    assert.deepEqual(readerInternalOnly.rows.map((row) => row.id), [second.id]);
    assert.equal(await getPublicResolution(second.id), null);
    assert.ok(await getPublicResolution(first.id));
    await assert.rejects(getResolutionForUser(outsider, first.id), /Kein Zugriff/);
    assert.equal((await getResolutionForUser(reader, second.id)).resolution.internalNote, "Vertraulich");

    await reinstateResolution(writer, first.id, repealed.revision);
    const [reinstated] = await db.select().from(s.resolutions).where(eq(s.resolutions.id, first.id));
    assert.equal(reinstated.repealedOn, null);

    // Papierkorb: einzelner Beschluss (Schreibrecht), Unterregister (nur Admin, exakter Name).
    await assert.rejects(moveToTrash(reader, "resolution", second.id, "LÖSCHEN"), /Schreibzugriff/);
    const resolutionEntry = await moveToTrash(writer, "resolution", second.id, "LÖSCHEN");
    assert.equal((await getResolutionForUser(admin, first.id)).resolution.id, first.id);
    await assert.rejects(getResolutionForUser(admin, second.id), /nicht gefunden/);
    await restoreTrashEntry(admin, resolutionEntry, "WIEDERHERSTELLEN");
    assert.ok((await getResolutionForUser(reader, second.id)).activity.some((entry) => entry.type === "restored"));

    const trashedAgain = await moveToTrash(writer, "resolution", second.id, "LÖSCHEN");
    await assert.rejects(moveToTrash(writer, "resolution_register", kot, "LÖSCHEN", { entityName: `Köthen ${suffix}` }), /Administrationskonten/);
    await assert.rejects(moveToTrash(admin, "resolution_register", kot, "LÖSCHEN", { entityName: "falsch" }), /Namen/);
    const registerEntry = await moveToTrash(admin, "resolution_register", kot, "LÖSCHEN", { entityName: `Köthen ${suffix}` });
    assert.equal((await accessibleRegisters(writer)).length, 0);
    assert.equal(await getPublicResolution(first.id), null);
    await assert.rejects(createResolution(admin, kot, input()), /Kein Zugriff/);
    await assert.rejects(db.update(s.resolutions).set({ title: "x" }).where(eq(s.resolutions.id, first.id)), (error: Error & { cause?: Error }) => /Papierkorb/.test(`${error.message} ${error.cause?.message}`));
    await restoreTrashEntry(admin, registerEntry, "WIEDERHERSTELLEN");
    assert.ok(await getPublicResolution(first.id));
    const purgeEntry = await moveToTrash(admin, "resolution_register", kot, "LÖSCHEN", { entityName: `Köthen ${suffix}` });
    await purgeTrashEntry(admin, purgeEntry, "ENDGÜLTIG");
    assert.equal((await db.select().from(s.resolutions).where(eq(s.resolutions.registerId, kot))).length, 0);
    const [orphanEntry] = await db.select().from(s.trashEntries).where(eq(s.trashEntries.id, trashedAgain));
    assert.equal(orphanEntry.state, "purged");
  } finally {
    await db.update(s.resolutionSettings).set({ publicEnabled: settingsBefore.publicEnabled }).where(eq(s.resolutionSettings.id, 1));
  }
});
