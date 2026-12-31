# Scatternet66 on the old network

A program that scatters the sealed text of the sites over Mainline, the network of ordinary computers that BitTorrent programs have formed since 2005. It uses that network's own published rules for storing small notes (BEP 44). It shares no downloads and needs no account.

- `node oldnet.mjs scatter`: fetches the sealed text packs, cuts them into slices of at most 960 bytes and leaves each slice with about 15 computers.
- `node oldnet.mjs keep`: the same, again every hour, for as long as it runs. Every hour the slices get new addresses, so they land on other computers.
- `node oldnet.mjs read bje66.com PUBLIC-ADDRESS`: puts a site's text back together from the old network alone.
- `node test.mjs`: tests everything on a practice network of 300 computers.

It needs Node 20 or newer and nothing else. The first `scatter` or `keep` makes `owner-key.json` on that computer. That file is private: never share or upload it. The public address it prints is not secret.

Limits: the network forgets a note after about two hours, so one computer has to keep running `keep`. It is only for small text, not whole websites, and only for public sites. A web page can't read it directly; this program can.

© 2026. Property of BJ Engelbrecht. All rights reserved.
