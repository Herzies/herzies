-- GM lives on the account (accounts.gm, 00190). The herzie's own flag goes.
--
-- Apply after the `chat` and `town-ticket` functions that read accounts.gm
-- are deployed: the ones before them select this column, and without it
-- nobody can chat or enter the Town.

alter table public.herzies drop column gm;
