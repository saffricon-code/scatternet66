# The Scatternet66 program

A hosting platform on devices of your own. It does everything GitHub and Cloudflare did for Scatternet66, so it can run without them. It needs Node 20 or newer and nothing else.

## What took the place of what

| Job | Was done by | Now |
|---|---|---|
| Front page, plain addresses, hosting desk | GitHub Pages | the program |
| Real websites on their own domain names | GitHub Pages | the program, straight from the pieces |
| Security certificates (https) | GitHub and Cloudflare | the program, with Let's Encrypt |
| Keeping the pieces | four GitHub repositories and Cloudflare | your own devices |
| Moving the pieces every 15 minutes | GitHub Actions and a Cloudflare timer | your devices between themselves |
| Watching the sites, alerts | Cloudflare, and GitHub's emails | the program, straight to your phone |
| The connection to Claude | Cloudflare | the program, at `https://YOUR-ADDRESS/mcp` |
| The signed map on the old network | the program | the program |

## What it still needs from outside

- **A device that stays on and that visitors can reach.** A phone line usually can't be reached. A home line can, if the router sends ports 80 and 443 to the device (the program asks the router by itself). A small rented server always can. Devices that can't be reached still count: they hold pieces and phone the others.
- **Your domain names**, pointed at that device.
- **Let's Encrypt** (a non-profit) for the certificates. Without a certificate, browsers and Claude refuse a site.
- Alerts travel through your phone's own notification service. It can't read them.

## How many devices

- **One:** works, but your sites are down when it is off.
- **Two:** each keeps every piece. One may go down.
- **Three or more:** every piece is on two devices and moves on every 15 minutes. Any two may go down. With many large sites the moves come further apart, so all devices together use about 1 GB of data a day at most.

Visitors come in through the devices that can be reached. Put two of those in your domain's A records, in different places, and browsers go to the second when the first is down.

## Start

**Windows:** install Node from nodejs.org, then double-click `START.bat`.
**Linux or Mac:** `node scatter66.mjs start`, then open the address it shows.
**A rented Linux server:** one line, with your own desk number:

    curl -fsSL https://scatternet66.com/server.sh | sudo sh -s -- scatternet66.com YOUR-DESK-NUMBER agree

It installs Node and the program, makes it start by itself (also after a power cut), approves your phone, brings your sites over, and shows the number address to put in your domain's A records. The word `agree` accepts the terms of Let's Encrypt (letsencrypt.org/repository). The same line brings the program up to date later.

**Another device:** on the desk, tap Add a device, and type the code on the new device. For a rented server the desk gives a ready text: paste it in the “start script”, “user data” or “cloud-init” box while you order the server, and it sets itself up and joins. It works once, for an hour. A new device can get the program from `https://YOUR-ADDRESS/program.zip`.

## When everything else is gone

On any computer with this program and your public address (64 letters and numbers, not a secret; `status` shows it):

    node scatter66.mjs restore bje66.com PUBLIC-ADDRESS

It finds the signed map on the old network, then the pieces, and puts the whole site back in a folder. `read` gets only the text, from strangers' computers alone, even when none of your devices is left.

## Private

The folder `my-data` holds your keys and certificates. Never share it. If a device is stolen, take it out on the desk straight away: the others then get a new key. The thief could still sign a false map with the old owner's key, so also run `node scatter66.mjs newkey` on one of the others and keep the new public address.

## Limits

- Websites are pages, pictures and scripts. Forms don't send, and there is no database.
- 100 sites, 600 MB together, 20 MB each once squeezed.
- The program doesn't update itself.

© 2026. Property of BJ Engelbrecht. All rights reserved.
