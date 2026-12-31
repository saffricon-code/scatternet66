# Scatternet66

The front door of a scattered net. Type a code and a locked website comes back together from pieces kept in several places.

## How it works

- Each site is locked, cut into 3 pieces and spread. Any 2 pieces rebuild it, and the places can't read what they carry.
- The pieces sit in the `nomad` folder of aiinnernet.com, bje66.com and ppuindex.com and move along every 15 minutes. Cloudflare keeps a sealed copy of every piece as well, and starts the moves.
- When a site changes, its spare copy is made again a day later. The wait keeps a mistake or a break-in on the real site out of the spare copy. To copy at once: Actions, Nomad hop, Run workflow, tick the box.
- A lost or damaged piece is rebuilt from the others.

## If a site goes down

Each scattered site has its own folder here, such as `scatternet66.com/bje66.com/`. Point the broken site's domain to that address and visitors see the spare copy.

The watchman in Cloudflare checks the sites every 10 minutes. It posts an issue here when a site goes down, when the moves get stuck, or when the GitHub key is about to run out.

## Hosting

At `scatternet66.com/host/` an approved phone or computer can put a website online. It is locked and cut on that device before it is sent. A public site opens at `scatternet66.com/its-name` and Claude can show it. A site for "only people with the link" can't be read by the place that stores it. These sites are stored at Cloudflare, not in this repository.

## In Claude

With the Scatternet66 connector, ask Claude to show a site, to answer from it, or whether everything is working.

## Files

- `index.html`: the page where a code is typed. `chat.html`: the same thing inside a Claude chat.
- `net.json`: the public list of places and sites. Only public websites belong in it.
- `404.html`: opens hosted sites at their plain addresses. `host/`: the hosting desk. `program/`: the platform for devices of your own. It can run without GitHub and Cloudflare; see its own README. `program.zip` and `server.sh`: the same program packed, and its one-line setup for a rented server.
- `.github/workflows/alert.yml`: posts the watchman's messages.

© 2026. Property of BJ Engelbrecht. All rights reserved.
