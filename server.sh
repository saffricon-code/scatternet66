#!/bin/sh
# Turns a fresh rented Linux server into a Scatternet66 device. Run it as root:
#   curl -fsSL https://scatternet66.com/server.sh | sh -s -- scatternet66.com DESK-NUMBER agree
#   curl -fsSL https://scatternet66.com/server.sh | sh -s -- join-CODE            (to add it to devices you already have)
# It also works when pasted into the "start script", "user data" or "cloud-init" box of a hosting company, with #!/bin/sh as the first line.
# "agree" accepts the terms of Let's Encrypt (letsencrypt.org/repository), which gives the free security certificates.
set -eu
FROM=${FROM:-https://scatternet66.com}; DIR=/opt/scatternet66
[ "$(id -u)" = 0 ] || { echo "Run this as root: put sudo in front of sh."; exit 1; }
[ $# -ge 1 ] || { echo "Say what to do: ADDRESS DESK-NUMBER agree, or a joining code."; exit 1; }
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  case "$(uname -m)" in x86_64) A=x64;; aarch64) A=arm64;; *) echo "This kind of machine is not supported."; exit 1;; esac
  T=$(mktemp -d); cd "$T"; curl -fsSLO https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt; F=$(grep -o "node-v[0-9.]*-linux-$A.tar.gz" SHASUMS256.txt | head -1)
  curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$F"; grep " $F\$" SHASUMS256.txt | sha256sum -c - >/dev/null || { echo "Node did not arrive properly. Try again."; exit 1; }
  tar -xzf "$F" -C /usr/local --strip-components=1 --exclude='*.md' --exclude=LICENSE; cd /; rm -rf "$T"
fi
mkdir -p "$DIR"; curl -fsSL "$FROM/program.zip" -o "$DIR/new.zip"
node -e 'const fs=require("fs"),[z,to]=process.argv.slice(1),b=fs.readFileSync(z);let p=b.readUInt32LE(b.length-6);for(let n=b.readUInt16LE(b.length-12);n--;){const l=b.readUInt16LE(p+28),f=b.toString("utf8",p+46,p+46+l).split("/").pop(),s=b.readUInt32LE(p+20),o=b.readUInt32LE(p+42);if(b.readUInt16LE(p+10)||!/^[\w.-]+$/.test(f))throw 1;fs.writeFileSync(to+"/"+f,b.subarray(o+30+l,o+30+l+s));p+=46+l}' "$DIR/new.zip" "$DIR"
rm "$DIR/new.zip"; cd "$DIR"
# Some companies lock every door inside the server itself. Only the two doors of a website are opened.
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then firewall-cmd -q --permanent --add-service=http --add-service=https; firewall-cmd -q --reload
elif command -v iptables >/dev/null && iptables -S INPUT 2>/dev/null | grep -Eq -e '-j (REJECT|DROP)' -e '-P INPUT DROP'; then
  for p in 80 443; do iptables -C INPUT -p tcp --dport $p -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport $p -j ACCEPT; done
  if [ -f /etc/iptables/rules.v4 ]; then iptables-save > /etc/iptables/rules.v4; elif [ -f /etc/sysconfig/iptables ]; then iptables-save > /etc/sysconfig/iptables; fi
fi
if systemctl is-active -q scatternet66; then systemctl restart scatternet66; echo "The program was brought up to date."; else node scatter66.mjs install; fi
i=0; until node scatter66.mjs status >/dev/null 2>&1; do i=$((i+1)); [ $i -lt 30 ] || { echo "It did not start. Look at: journalctl -u scatternet66"; exit 1; }; sleep 1; done
case "$1" in
  join-*) node scatter66.mjs join "$1";;
  *) [ -z "${2:-}" ] || node scatter66.mjs approve "$2" --owner; node scatter66.mjs bring; if [ "${3:-}" = agree ]; then node scatter66.mjs home "$1" --agree; else node scatter66.mjs home "$1"; fi;;
esac
echo; node scatter66.mjs status
