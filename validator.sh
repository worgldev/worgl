#!/usr/bin/env bash
# Local validator with worgl at its real id. RPC http://127.0.0.1:7999
export PATH=/root/.local/share/solana/install/releases/2.1.21/solana-release/bin:$PATH
cd "$(dirname "$0")"
exec solana-test-validator --reset --quiet --ledger /tmp/worgl-ledger --rpc-port 7999 --faucet-port 8011 --gossip-port 7990 --dynamic-port-range 8100-8180 \
  --bpf-program P8LLLfq9J8fPPB2Y6Z3wZWbpvp3CtFgmaigmeKcTRf8 program/target/deploy/worgl.so
