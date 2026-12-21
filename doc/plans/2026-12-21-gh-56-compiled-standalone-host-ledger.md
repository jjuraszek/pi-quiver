# Ledger - loop engine
**Spec:** `doc/specs/2026-12-21-gh-56-compiled-standalone-host.md`
base: 01f242c6a3d06751451af2d30b2dda739f4bb6e2
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 5
allowance: 10
returned: 5 | home | ec820db8846126593837503daa29acc406c7f4c5

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | done | 1 | timeout -k 30 150 env -u PI_CODING_AGENT_DIR node --test test/unpdf-worker.test.ts test/doc_to_md.test.ts; 141 passed, 0 failed, 1 Windows-only skip; pi-bin and bun each extracted text and metadata with empty PATH and broken node; SEA without PATH node returned the standalone-host diagnostic |
| 2 | done | 0 | timeout -k 30 150 env -u PI_CODING_AGENT_DIR node --test test/unpdf-worker.test.ts; 13 passed, 0 failed, 0 skipped; node, pi-bin and bun enforced 500ms text and 750ms info deadlines, mid-flight cancellation and a 1-byte cap |
| 3 | done | 1 | timeout -k 30 150 env -u PI_CODING_AGENT_DIR node --test test/fetch-core.test.ts test/unpdf-worker.test.ts; 29 passed, 0 failed, 0 skipped; pi-bin and bun matched Node fetch Markdown, local HTML bundles and PDF text and info with empty PATH; pi and pi-bolt RPC startup registered both tools without loader errors |
| 4 | done | 1 | timeout -k 30 450 env -u PI_CODING_AGENT_DIR node --test test/packed-install.test.ts test/doc-to-md-cli.test.ts test/fetch-core.test.ts; 39 passed, 0 failed, 0 skipped on Node 26.15.1; source and installed CLI matched pre-change fetch and local HTML Markdown, PDF text and six-page metadata |
| 5 | done | 1 | timeout -k 30 10 node -e 'require("assert").equal(require("./package.json").engines.node,"^24.15.0 \x7c\x7c >=26.0.0"), [require("./package.json").description,require("fs").readFileSync("README.md","utf8")].forEach(s=>["Node-hosted Pi","standalone pi-quiver CLI",require("./package.json").engines.node,"Compiled standalone Bun Pi","Pi-Bolt","at runtime","without a separate node on PATH"].forEach(t=>require("assert")(s.replaceAll("`","").includes(t),t)))'; Node engine range unchanged; both texts state the Node requirement and the compiled Bun exception |

## Decisions

row 0 done | seeded 1 rows, closed 0 on baseline | 1
row 1 done | Bun hosts run the PDF worker in script mode from its own directory, and non-Bun standalone hosts report a missing PATH node. | Use resolveUnpdfSpawn in lib/doc-to-md-core.ts to inspect launch plans or pass a worker path to runTierReal to exercise the bounded launch.
row 2 done | Verified text and info deadlines, cancellation after worker readiness and real PDF output caps on Node, pi-bin and Bun. | Reuse limitsProbe in test/unpdf-worker.test.ts with runHost to check the worker limits on another executable.
row 3 done | Fetch and local HTML conversion now match Node on pi-bin and Bun without PATH entries, and both Pi launchers registered the tools. | Use createHtmlDom in lib/fetch-core.ts for synchronous HTML parsing and parityProbe in test/unpdf-worker.test.ts to compare host outputs.
row 4 done | Verified that Node and the installed CLI preserve pre-change Markdown for fetched HTML, local HTML and PDF text, plus PDF metadata. | Use runPacked in test/packed-install.test.ts to run the installed CLI without Python while serving local HTTP fixtures.
row 5 done | Documented which hosts need Node and which run without it; the v6.16.0 changelog still attributes a Node floor to unpdf 2, but unpdf 2.2.3 declares none. | Use README.md#prerequisites for host requirements and package.json engines.node for the supported Node range.
