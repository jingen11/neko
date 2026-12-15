#!/usr/bin/perl
# Loopback TCP relay to the solar inverter.
#
# macOS Local Network privacy blocks the dashboard (a launchd daemon running as
# a normal user) from opening connections to LAN hosts, and there is no CLI to
# grant it. Root daemons are exempt, so this tiny relay runs as root and the
# dashboard talks to 127.0.0.1 instead (SOLAR_HOST=127.0.0.1).
#
# It uses the system perl (root-owned, SIP-protected) rather than Homebrew node,
# which is user-writable and would let anything running as the user gain root.
#
# Usage: solar-relay.pl <listen-port> <upstream-host> <upstream-port>
use strict;
use warnings;
use IO::Socket::INET;
use IO::Select;

my ($listen_port, $up_host, $up_port) = @ARGV;
die "usage: $0 <listen-port> <upstream-host> <upstream-port>\n"
  unless $listen_port && $up_host && $up_port;

$SIG{CHLD} = 'IGNORE';    # auto-reap per-connection children
$| = 1;

my $server = IO::Socket::INET->new(
  LocalAddr => '127.0.0.1',
  LocalPort => $listen_port,
  Proto     => 'tcp',
  Listen    => 16,
  ReuseAddr => 1,
) or die "listen 127.0.0.1:$listen_port: $!\n";

print "solar-relay: 127.0.0.1:$listen_port -> $up_host:$up_port\n";

while (1) {
  my $client = $server->accept or next;
  my $pid = fork;
  if (!defined $pid) { warn "fork: $!\n"; close $client; next; }
  if ($pid) { close $client; next; }

  # child
  close $server;
  my $up = IO::Socket::INET->new(
    PeerAddr => $up_host,
    PeerPort => $up_port,
    Proto    => 'tcp',
    Timeout  => 5,
  );
  unless ($up) { warn "solar-relay: connect $up_host:$up_port: $!\n"; close $client; exit 0; }

  my $sel = IO::Select->new($client, $up);
  my $buf;
  RELAY: while (1) {
    # Close idle connections after 5 minutes so stuck sockets don't pile up.
    my @ready = $sel->can_read(300) or last;
    for my $fh (@ready) {
      my $n = sysread($fh, $buf, 65536);
      last RELAY unless $n;
      my $to = $fh == $client ? $up : $client;
      my $off = 0;
      while ($off < $n) {
        my $w = syswrite($to, $buf, $n - $off, $off);
        last RELAY unless defined $w;
        $off += $w;
      }
    }
  }
  close $client;
  close $up;
  exit 0;
}
