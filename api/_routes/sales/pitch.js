// /api/sales/pitch   key lines for the top of a spec request page, written by Claude (admin)
//   GET                    -> { configured, live }   is ANTHROPIC_API_KEY set; can the ROI plan be read
//   POST { problem, stage, roiUrl } -> { headlines: [3], lines: [3], problem, fromCall }
//                             options for sales to pick and edit
//                             problem: a few words about what the client wants solved
//                             roiUrl: the client's ROI plan from the sales call (the live tool). When it can be
//                             read, the lines are written from the plan and from what was said in the call, and
//                             problem may be left empty: the answer then carries one written from the call
//                             stage: "discovery" (the spec request page, default) or "deal" (the order page)
// Saving is part of the spec request or the deal itself (sales/discovery or sales/deals, field pitch).
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { requireSales } from "../../_lib/auth.js";
import { str } from "../../_lib/sales.js";
import { pitchConfigured, writePitch } from "../../_lib/ai-pitch.js";
import { liveBrief, liveConfigured } from "../../_lib/live.js";

export default route(["GET", "POST"], async (req, res) => {
  requireSales(req);
  if (req.method === "GET") return json(res, 200, { configured: pitchConfigured(), live: liveConfigured() });
  const b = await readJson(req);
  const problem = str(b.problem, 500);
  const brief = b.roiUrl ? await liveBrief(str(b.roiUrl, 500)) : null;
  if (problem.length < 3 && !brief) throw new HttpError(400, b.roiUrl ? "roi_unavailable" : "bad_problem");
  const out = await writePitch(problem, b.stage === "deal" ? "deal" : "discovery", brief);
  json(res, 200, { ...out, fromCall: Boolean(brief) });
});
