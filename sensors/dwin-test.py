"""Talk to the DWIN display from the Mac: CH340 USB-serial -> MAX3232 -> DB9 -> HDL65011 -> display.

    python dwin-test.py [port]          default /dev/cu.usbserial-10

Sets the backlight to 100 %, then 50 % (the screen should visibly dim), then back to 100 %, and reads the
brightness register back. A DWIN T5L answers every write with 5A A5 03 82 4F 4B ("OK"): seeing that means
both directions work. Brightness on but no "OK" means the display hears us but its replies don't come back
(check the MAX3232's TXD/RXD to the CH340). Neither means nothing gets through: swap TXD/RXD first, then
check the DB9 crossing (the multimeter test in sensors/README.md).
"""

import sys
import time

import serial

PORT = sys.argv[1] if len(sys.argv) > 1 else "/dev/cu.usbserial-10"
s = serial.Serial(PORT, 115200, timeout=0.3)


def send(hexstr: str, note: str = "") -> bytes:
    s.reset_input_buffer()
    s.write(bytes.fromhex(hexstr))
    time.sleep(0.15)
    reply = s.read(64)
    ok = reply == bytes.fromhex("5AA503824F4B")
    print(f"-> {hexstr:<32} {note:<22} <- {reply.hex(' ').upper() or '(nothing)'}{'  OK' if ok else ''}")
    return reply


send("5A A5 05 82 00 82 64 64", "brightness 100 %")
time.sleep(1)
send("5A A5 05 82 00 82 32 32", "brightness 50 %: dims")
time.sleep(2)
send("5A A5 05 82 00 82 64 64", "brightness 100 % again")
time.sleep(0.5)
# read 1 word from 0x0082: answer 5A A5 06 83 00 82 01 <hi> <lo>
r = send("5A A5 04 83 00 82 01", "read brightness")
if len(r) >= 9 and r[3] == 0x83:
    print(f"brightness register: {r[7]} % on, {r[8]} % standby")
s.close()
