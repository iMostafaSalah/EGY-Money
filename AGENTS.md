<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## App architecture
- Keep original evidence hashing and Canvas processing in `src/services/canvasForensics.ts`; never mutate the original image, so the evidence fingerprint remains meaningful.
- Keep model loading and denomination inference in `src/services/tfjsClassifier.ts`, separate from evidence fusion; heuristic scores are uncalibrated and do not establish authenticity.
- Keep verdict rules in `src/services/decisionEngine.ts` with tests under `src/test`; synthetic specimens and heuristic-only evidence must abstain.
- Use shared Arabic RTL shell in `src/components/forensics/shared.tsx` and distinct content routes; browser media APIs run only in handlers or effects for SSR safety.
- Reference security zones are illustrative normalized schematics, not calibrated denomination templates; expose that limitation wherever shown.

- Optional TF.js models require a validated labels.json class order and matching nonnegative outputs; preprocessing is RGB [0,1] resized to model shape, to avoid silent class-order mismatches.
