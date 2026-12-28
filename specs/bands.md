# Bands

**Status:** built, not released. The rules are in `packages/shared/src/band.ts` and migration `00196_bands.sql` (every table and function; a test keeps the two in step). The routes are under `packages/web/src/app/api/band/`, the band window is `BandView.tsx`, Pepper's panel `PepperPanel.tsx`, the warehouse's `WarehousePanel.tsx`, the Hall `town/townHallPlan.ts` with `Buildings.tsx`, and the Wilds' ally rules `packages/shared/src/wilds-pvp.ts` with the Town server's `wilds.ts`. To release: the migration, the `sync` and `town-ticket` functions, the Town server (no protocol bump: an older app only lacks tags and allies), the website, then the app. An app ahead of its Town server works too, but until that server knows the headland behind the Town Hall, everyone else sees a herzie who is out there standing at Town's round edge.

## Problem
Herzies can be friends, trade and duel, but nothing lets a group belong together. There is no shared name to wear, nothing to build as a group, and on the Wilds everyone is everyone's enemy, friends included.

## Appetite
**XL.** Bands touch the database, the API, the Town server, three new windows, a new building and the Wilds' rules. Built in six slices, each working before the next: the band itself, the app, the Town, the Wilds, the warehouse, donations and levels.

## Solution

### Founding
- Founding is a quest, **"Form a Band"**, given by Pepper, the Band Manager, outside the Town Hall. Her panel offers it to any herzie in no band: what it takes, its objectives, its reward (the band, and you its Kingpin) and that it lapses. Below **level 25** (the last stage) the offer is shown locked, with the level it needs.
- **Accepting it is taking a charter.** Accept asks for the band's name and tag; "Take the charter" reserves both, and only then is the quest accepted. Back returns to the offer with nothing taken.
- **Objective one: two other herzies sign the charter.** Signers must be in no band; any level. They are invited the way members are, and become founding members (Rookies). A signer has no quest, only the charter they signed.
- **Objective two: bring it back to Pepper with the fee.** With both signatures the quest is ready to turn in; Pepper's card in Town gets its "!". Turning it in at her costs **5,000 coins**. The band is founded and the founder is its Kingpin.
- While it is held, the quest is at Pepper (the charter, each objective, when it lapses, Turn in) and in the Quests window, in a section of its own above the dailies and weeklies: it belongs to neither and never resets. Notices say it accepted, each signature, and when it is ready to turn in.
- An unfinished charter lapses after **7 days**, and the quest with it; the name and tag are free again. The founder can abandon it sooner ("Tear up the charter"), and a signer can withdraw.
- The quest has no state of its own: the charter is all of it, and the app reads it off the band sync (`pepper.ts`).
- A herzie has one band. Holding or having signed a charter counts as one.

### Names and tags
- **Name:** 3–20 characters, the same ones herzie names allow (letters, digits, spaces, hyphens, underscores). Unique, ignoring case.
- **Tag:** 2–3 characters, A–Z and 0–9, always capitals. Unique.
- Both go through a word filter: the chat's blocklist, plus a short list of tags that are slurs, crude, or pass for staff (GM, MOD…).
- **Renaming:** the Kingpin, at Pepper, once every 30 days, 2,500 coins. Name, tag or both.
- A GM can force a rename or disband a band through an admin route.

### Roles
| | Kingpin | Executive | Rookie |
|---|---|---|---|
| Invite, withdraw an invite | yes | yes | |
| Set the band notice | yes | yes | |
| Kick | yes | | |
| Promote and demote | yes | | |
| Hand over the crown | yes | | |
| Open or close the warehouse to Rookies | yes | | |
| Rename, disband | yes | | |
| Take from the warehouse | yes | yes | if open, after 3 days |
| Put into the warehouse, donate | yes | yes | yes |

- A band holds up to **20** members, the Kingpin included. Any number may be Executives.
- Handing over the crown needs no acceptance. The old Kingpin becomes an Executive.

### Invites
- Anyone can be invited, any level, online or not: "Invite to band" in the Town player menu and on the profile card, or by name in the band window.
- An invite waits **7 days**. One open invite per band and herzie, at most 20 open per band, and no re-invite for 7 days after a decline.
- Settings → Privacy has "Band invites: Everyone / Friends only / Nobody". The server holds it, since invites arrive while you're away; the inviter is told at once.
- An invite arrives as a prompt, like a friend request, and waits in the Social window if closed.

### Leaving
- Leave any time. After leaving a founded band by choice, **24 h** before joining, signing or founding again. None after being kicked, or when the band disbands.
- The Kingpin can't leave while there are other members: hand the crown over, or disband. Alone, leaving disbands the band.
- **A Kingpin who stops playing:** after 30 days away, the longest-serving Executive may claim the crown in the band window (no Executives: the longest-serving Rookie). The old Kingpin becomes an Executive.
- **Disbanding:** the Kingpin, any time, at Pepper, after typing the band's name. Refused while the warehouse holds anything. Everyone is told; the name and tag are free at once.
- Nobody leaves a band, or is kicked from one, while they're on the Wilds.

### Where the band shows
- **Name plate:** the tag on a small line above the name, for everyone in Town. A band-mate's tag is green.
- **Profile card:** band name, tag, level and the herzie's role. That is all an outsider sees of a band.
- **Town player menu** heading, **friends list** rows and **herzie leaderboard** rows carry the tag. Chat doesn't.

### The band window (G)
- Hidden until you're in a band or hold a charter. Before that, G says: "You're not in a band. Pepper at the Town Hall can help."
- **Header:** tag, name, level, the XP bar, members n/20, and the band notice (one line, 140 characters, word-filtered).
- **Members:** role, name, level, online or last seen, coins donated. A member's row menu: Profile, Promote, Demote, Kick, Hand over the crown.
- **Invites** (Kingpin and Executives): invite by name, open invites, withdraw.
- **Log:** the last 200 things that happened: joins, leaves, kicks, rank changes, donations, level-ups, warehouse moves. Every member can read it.
- **Settings:** the warehouse switch, Leave band, Claim the crown when it applies.
- With a charter, the window shows the charter instead: name, tag, signatures, when it lapses, who has signed, and asking for signatures. To its founder it also says how "Form a Band" stands: how many signatures are still to come, then that it is ready to turn in at Pepper and what the fee is.

### The Wilds
- **Band-mates can't hurt each other.** Casts, slams, spins, traps and bleeds all pass them by, and shots fly through them. Their names are green.
- **Band-mates are allies.** What reaches allies in a boss fight reaches them: the Bard's heal bolts, Soothing Drones, a Cymbrella's dome, Haste, Rage, Focus. At full strength.
- **Resurrect works** on a downed band-mate: it gets up where it fell, without the trip to camp. The card it dropped stays dropped.
- **Helping never flags you:** it doesn't end your arrival protection or put you in combat.
- **Help doesn't cross the safe camp's edge,** in or out, as blows don't. A healer stands out in the open.
- **Caches:** band-mates in the ring hold it together; only herzies of another band, or none, contest it. It opens for whichever of them reaches 10 s first, and the loot is that herzie's.
- **Dropped cards:** unchanged. The one who took the herzie down has 15 s alone with it.
- Duels in Town are by consent, so band-mates can still duel.

### The warehouse
- A timber wing on the Town Hall's right-hand end, its doors open onto a cobbled yard. You can walk in as far as the counter, the band's instruments, amps and crates on the shelves behind it. "Open warehouse [E]", there or in front of the doors.
- **Items only.** 24 tiles, counted as a bag counts them (a stackable item is one tile).
- Anyone in the band puts things in. Worn copies and copies the other loadout holds can't go in, as with trades.
- **Taking out:** the Kingpin and Executives. The Kingpin can open it to everyone; a Rookie then waits 3 days after joining. Taking out needs room in the bag.
- What's put in is the band's.
- Every move is in the band log; the warehouse's Log tab shows just those.

### Donations and levels
- At Pepper, a member gives coins to the Town Hall. **1 coin is 1 band XP,** and the coin is gone.
- Each herzie gives at most **5,000 a day** (UTC), so levels come from many hands.
- **Ten levels.** Each costs about 1.6× the one before:

| Level | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|
| Total XP | 10,000 | 26,000 | 51,000 | 91,000 | 156,000 | 261,000 | 431,000 | 701,000 | 1,131,000 |

- Donations go on counting past level 10.
- Donations stay with the band when a member leaves. The roster shows what each member has given.
- Every member gets a notice when the band levels up.
- **What levels give:** not decided. Levels are built so a benefit can be attached to one later.

### The Bands board
- A "Bands" tab in the Leaderboard window: rank, tag, name, level, members. Sorted by level, then XP, then the older band. The top 100, your own marked. No Friends/Global or month switch.

### The Town Hall
- On the headland at Town's north-west edge, across the river, turned to face the plaza. The brick bridge and a cobbled road lead straight up to its steps, in line with the Crystal. About 10 seconds at a run from where herzies arrive.
- Its front is the side its wings are on, wherever it's put on the map. The map editor moves it and turns it (5° at a time) to face where it should.
- A long two-storey hall in dark red brick dressed with sandstone, on a stone plinth: a wing with a crow-stepped gable at either end, steep dark roofs, a short flight of steps up to an arcade of round arches with a balcony over it, and a square clock tower from the middle with a belfry, a spire and a red flag. The clock shows the Town's time of day.
- 15×8 tiles. The plinth is 1 high and the walls 7.6 on top of it, the clock at about 13.3 and the flag's top about 21.4 (the home's ridge is 9.1): by far the biggest building in Town.
- Not entered, but for the warehouse. Pepper stands outside.

### Pepper
- Strict but fair, and sure that nobody does anything alone. Dry, short lines; the politics as a wink.
  - "A band of one is a hobby. Bring me two signatures."
  - "Kingpin is a job, not a crown. I've had to explain this before."
  - "From each according to their playlist, to each according to their need."
- Grown up, pepper red sinking to dark crimson, her white hair braided and put up, in Fylling's Necktie, Cape and Monocle and Shiny Loafers. No hat: she doesn't hold with them, or with crowns.
- Founding, renaming, disbanding and donating all happen at her.

## Rabbit Holes
- **Two judges on the Wilds.** The room decides who is a foe and who is an ally; the app's aim assist and heal lock mirror it. If they disagree, the app locks onto herzies the room ignores.
- **A stale ticket.** The band travels in the Town ticket, which lasts 10 minutes. The app renews it when the band changes; a kicked herzie that doesn't is still an ally to its old band until it lapses. Refusing kicks and leaves on the Wilds covers the case that matters.
- **Full-strength heals.** One Bard roughly cancels one attacker (3.6% of health a second against 3–7%). Two Bards and Resurrect make a band hard to bring down. Accepted; the camp's edge is the limit.
- **A lost Kingpin.** A deleted account takes its member row with it. The crown passes to the next in line in the database, not in the app.
- **The G key.** Players could bind G to a hotbar slot. Those slots go back to their default key.
- **Sync's shape lives in five places** (the game loop, the edge function, the web route, the shared type, the app's Rust). Band state rides in one field in all of them.
- **Constants in SQL and TypeScript.** Fees, caps, the level curve and the warehouse's size are in both; a test reads the migration and checks they agree.

## No-gos
- No band chat.
- No coin vault: coins only go to the Town Hall.
- No walking into the Town Hall.
- No "listening now" for band-mates who aren't friends.
- No band card or roster for outsiders; clicking a band on the board does nothing.
- No bands board on the website.
- No level benefits yet.
- No title for founding a band.
- No alliances, band wars or band-against-band scoring.
- The killer's 15 s with a dropped card is not shared with the band.
