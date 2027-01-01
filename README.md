# Paseo Plugins

Personal monorepo of Paseo plugins. Each plugin lives in its own subdirectory under `plugins/` with its own `paseo-plugin.json` and dependencies.

## Plugins

| Directory | Plugin ID | Description |
| --- | --- | --- |
| [`plugins/om-status`](plugins/om-status/README.md) | `paseo-om-status` | Check Pi Observational Memory status and browse observations and reflections without sending a message. |
| `plugins/video-stream` | `video-stream` | Progressive chunked video player for Paseo file tabs across desktop, browser, and mobile (supports >100 MB videos without hitting WebSocket frame limits). |

## Installing a plugin from this repo

Local checkout:

```bash
paseo plugin install /path/to/repo/plugins/om-status
paseo plugin install /path/to/repo/plugins/video-stream
```

From Git:

```bash
paseo plugin install git:<repo-url>:plugins/video-stream
```
