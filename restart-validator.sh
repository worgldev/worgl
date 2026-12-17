#!/usr/bin/env bash
# restart the worgl local validator on :7999 (never touches other validators)
cd "$(dirname "$0")"
for p in $(pgrep -x solana-test-val); do tr '\0' ' ' < /proc/$p/cmdline | grep -q -- "--rpc-port 7999" && kill $p; done
sleep 3
setsid ./validator.sh > /tmp/worgl-validator.log 2>&1 < /dev/null &
for i in $(seq 1 60); do curl -s localhost:7999 -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | grep -q ok && echo up && exit 0; sleep 2; done
echo "validator did not start"; exit 1
