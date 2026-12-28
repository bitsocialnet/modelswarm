#!/bin/sh
set -eu

ipfs config Pubsub.Enabled --json true
ipfs config Ipns.UsePubsub --json true
ipfs config AutoTLS.Enabled --json false
ipfs config Addresses.AppendAnnounce --json "[\"$IPFS_ANNOUNCE\"]"
# Kubo sizes its connection limits from the whole server. Size them to this container instead: 1 GiB allows 1024 inbound connections.
ipfs config Swarm.ResourceMgr.MaxMemory 1GiB
