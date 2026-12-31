# The Scatternet66 program

A hosting platform for a device of your own. It needs Node 20 or newer and nothing else.

- `node scatter66.mjs start`: opens the hosting platform at http://localhost:6600 on that device. It also keeps a full set of the sealed pieces of every public site, and works on the old network every hour. Add `--wifi` to let others on the same Wi-Fi open the sites. They can't change anything.
- `node scatter66.mjs map PUBLIC-ADDRESS`: fetches the map from the old network alone.
- `node scatter66.mjs restore bje66.com PUBLIC-ADDRESS`: finds a site through the map and puts the whole site back in a folder.
- `node scatter66.mjs read bje66.com PUBLIC-ADDRESS`: reads a site's text from the old network alone, even if every place is gone.
- `node test.mjs`: tests everything on a practice network of 300 computers.

## A scatter that rides on another scatter

Whole websites are scattered in pieces over a few places. The old network, Mainline, is the network of ordinary computers that BitTorrent programs have formed since 2005. By its published rules (BEP 44) anyone may leave small notes there. So it carries the map: where the pieces are now, and which public sites there are. The owner signs the map, so nobody else can send you to a false place. The only thing you need to find everything again is the owner's public address.

## Limits

- The old network forgets a note after about two hours, so `start` must keep running on one device.
- It holds small text only. The program shares no downloads.
- Sites added on this device's own desk are only on this device and its Wi-Fi. To put a site on the internet, use the hosting desk at https://scatternet66.com/host/.
- `my-data` holds your private key and your sites. Never share or upload that folder.

© 2026. Property of BJ Engelbrecht. All rights reserved.
