# Crucible on Solana

**Check whether an AI model's files are the ones its certificate lists, and see which Solana wallet signed it.**

[![tests](https://github.com/gopanihitansh5-collab/crucible-solana/actions/workflows/test.yml/badge.svg)](https://github.com/gopanihitansh5-collab/crucible-solana/actions/workflows/test.yml)

![Crucible explains that only line endings changed, and shows the certificate recorded on Solana devnet](docs/result.png)

A certificate lists each file behind a model with its SHA-256 fingerprint. The fingerprint of the whole certificate is written to Solana by the issuer's wallet. Anyone can then check their copy of the files in a web page, without a wallet.

[See the first record on Solana Explorer](https://explorer.solana.com/tx/5N5iSXHow7waxRLK87YiSrv2r2nvmUYdaqczeQgMvf4d113bjAjsbixps5vqoHozcgP5M1khtH7p1qQfjqAy69zF?cluster=devnet) (devnet, 18 December 2026)

## Same words, different file

The first real check failed on a file nobody had edited. Git on Windows had turned every line ending from `0A` into `0D 0A` during the download.

| | Bytes | SHA-256 starts with |
|---|---|---|
| Original `train.jsonl` | 11,695 | `c4fea1c0d09ebf00` |
| Windows copy | 11,756 | `f037db0c716afd4d` |

61 lines, 61 extra bytes, a completely different fingerprint. So Crucible now says when line endings are the only change. It makes that claim only after converting the file back and getting the certified fingerprint exactly.

**To avoid this in your own repo,** add this to `.gitattributes` before you fingerprint data files:

```
*.jsonl -text
```

## Try it

You need Node 22 or later.

```bash
npm ci
npm run dev        # open http://127.0.0.1:4173 and choose "See a changed file get caught"
```

Or check the example from the command line, including its Solana record:

```bash
node src/cli.mjs verify example/run4.cert.json \
  --file example/files/train.jsonl --file example/files/config.json --file example/files/manifest-4.json \
  --tx 5N5iSXHow7waxRLK87YiSrv2r2nvmUYdaqczeQgMvf4d113bjAjsbixps5vqoHozcgP5M1khtH7p1qQfjqAy69zF \
  --issuer 31xM9TXYhQ8CBxjMJQFuj1tQ1uVvxa5Tq1HLw5YvEBLF
```

It prints `RESULT: VERIFIED`. Change any file, or use another wallet address, and it prints `RESULT: FAILED`.

## How it works

1. **List.** Each file's name, size, role and SHA-256 go into a certificate with one exact text form.
2. **Sign.** The issuer's wallet writes `crucible-cert:1:sha256:<fingerprint>` with Solana's existing Memo program. There is no custom contract.
3. **Check.** Your browser fingerprints your files and compares them. They are never uploaded. If you ask for the Solana check, only the transaction ID is sent.

A Solana record counts only if the transaction succeeded, its memo matches exactly, and a wallet signed that memo. Paying the transaction fee is not enough.

## What it does not prove

- That a model is good or safe, or that its training was honest.
- Who owns a wallet. Get the maker's address from a source you trust, then compare it.
- When a model was trained. A record shows only that the certificate existed by that time.

## Limits today

- Devnet only. Publishing to any other network is refused in code.
- The example covers the training data, settings and original record of one real fine-tune. It does **not** include the trained model file (93,642,471 bytes).
- Publishing needs the command line. The website only checks and creates certificates.

## Tests

```bash
npm test                          # 22 offline tests
npm run build                     # build the site before the browser tests
python tools/e2e.py               # main flows, desktop and phone
python tools/e2e_attack.py        # attempts to get a false "match"
python tools/e2e_solana.py        # the real devnet record, then altered answers
```

The browser tests need Chrome and Python with Playwright.

On 18 December an AI agent was asked to make this tool give wrong answers, and it did. For example, a file from an earlier check was remembered, so a missing file still counted as a match. Each serious problem was fixed and now has a test.

## Publish your own certificate (devnet)

```bash
node src/cli.mjs make --name "My model" --base "Base model" --model model.safetensors --out my.cert.json
node src/cli.mjs new-key --key my.key.json       # test wallet; never put real money in it
node src/cli.mjs publish my.cert.json --key my.key.json --out my.record.json
```

Get free test SOL at [faucet.solana.com](https://faucet.solana.com) before publishing. Records are public and permanent.

## Should you use this in production?

No. Use [OpenSSF Model Signing](https://github.com/sigstore/model-transparency). This project explores what a wallet-signed record adds, and explains *why* a check fails. [train-to-earn](https://github.com/Solizardking/train-to-earn) also prepares Solana memos from model manifests.

## Background

The original [Crucible](https://github.com/Professional50coder/crucible) runs on 0G and existed before the Build Station Winter Challenge. The Solana version in this repository was started on 18 December 2026 and written with AI assistance.

MIT licensed. Built by [@Hitansh54](https://x.com/Hitansh54).
