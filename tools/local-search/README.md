# Local Rehab preview with no-key web search

For the Windows preview, run the following from the Rehab checkout:

```text
node tools/local-search/start-preview.mjs
```

The launcher builds a fresh static preview in `.tmp`, then serves it with the search bridge at **http://127.0.0.1:18773**. Wait for the bridge startup message and open the printed URL. It uses your existing Node and Python 3.10+; if automatic Python discovery fails, set `REHAB_PREVIEW_PYTHON` to your Python executable. The launcher does not stop an existing listener. If the old static preview still uses this port, close that preview before starting the bridge. `--build-only` packs the files without starting a service.

Use `--port 18782` for a separate QA preview so that the browser keeps its service worker, history and model configuration separate from the 18773 preview.

Under **教练 → 推理与联网 → 外部搜索**, manually select **DuckDuckGo HTML（本机）**, **DuckDuckGo Lite（本机）**, or **Bing（本机）**. Use external-first or external-only to test, and type a public query such as `联网搜索：NASA Apollo 11 mission overview`. The model's native search is separate. A missing bridge is shown as unavailable, not as a problem with the model. Providers can still decline, rate-limit or return no results; no sign-in, challenge or access restriction is bypassed.

The bridge is loopback-only and absent from the static web release. It accepts a bounded, explicitly supplied public query, not conversation history, credentials, or any attachment. See `test_bridge.py` for mock and contract tests.
