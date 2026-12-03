#!/usr/bin/env bash
# Builds a tiny Linux (Ubuntu kernel + busybox initramfs) used by the Machines network test.
# Output: $OUT/vmlinuz and $OUT/initramfs.gz   Needs: apt, dpkg-deb, zstd, cpio, gzip, busybox-static.
set -euo pipefail
OUT="${1:-/tmp/umbrel-test-linux}"; mkdir -p "$OUT"; cd "$OUT"
PKG="$(apt-cache depends linux-image-virtual | awk '/Depends: linux-image-[0-9]/{print $2}' | head -1)"
VER="${PKG#linux-image-}"
apt-get download "$PKG" "linux-modules-$VER" >/dev/null
rm -rf x initrd; mkdir x; for d in linux-image-*.deb linux-modules-*.deb; do dpkg-deb -x "$d" x; done
cp "x/boot/vmlinuz-$VER" vmlinuz
mkdir -p initrd/bin initrd/proc initrd/sys initrd/dev initrd/www
cp /usr/bin/busybox initrd/bin/busybox
zstd -dq "$(find "x/lib/modules/$VER" -name e1000.ko.zst | head -1)" -o initrd/e1000.ko
cat > initrd/udhcpc.script <<'SCRIPT'
#!/bin/busybox sh
case "$1" in bound|renew) ip addr add "$ip/$mask" dev "$interface"; [ -n "$router" ] && ip route add default via "${router%% *}";; esac
SCRIPT
cat > initrd/init <<'INIT'
#!/bin/busybox sh
/bin/busybox --install -s /bin
mount -t proc proc /proc; mount -t sysfs sys /sys; mount -t devtmpfs dev /dev
insmod /e1000.ko; sleep 2; ip link set eth0 up
udhcpc -i eth0 -n -q -s /udhcpc.script
echo "GUEST-IP: $(ip -4 addr show eth0 | awk '/inet /{print $2}')"
echo "GUEST-GW: $(ip route | awk '/default/{print $3}')"
HOSTPORT=$(sed -n 's/.*hostport=\([0-9]*\).*/\1/p' /proc/cmdline)
echo "GUEST-FETCHED: $(wget -q -O - -T 8 http://10.203.0.1:$HOSTPORT/hello)"
echo "guest-http-ok" > /www/index.html; httpd -p 8080 -h /www
echo GUEST-READY; sleep 600
INIT
chmod +x initrd/init initrd/udhcpc.script initrd/bin/busybox
(cd initrd && find . | cpio -o -H newc --quiet | gzip -9 > ../initramfs.gz)
echo "UMBREL_TEST_KERNEL=$OUT/vmlinuz UMBREL_TEST_INITRD=$OUT/initramfs.gz"
