-- Personal API tokens from before the rename start with "grm_" and are no longer accepted;
-- new tokens start with "orl_". Remove the old ones so they no longer appear under
-- "Mein Konto". Their board restrictions (api_token_boards) are removed by cascade.
DELETE FROM "api_tokens" WHERE "prefix" LIKE 'grm\_%';
