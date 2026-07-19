import { Router, type IRouter } from "express";
import { searchStocks, getStockMetrics } from "../lib/stockData";

const router: IRouter = Router();

router.get("/stocks/search", async (req, res): Promise<void> => {
  const q = (req.query.q as string) || "";
  if (!q || q.length < 1) {
    res.json([]);
    return;
  }
  const results = await searchStocks(q);
  res.json(results);
});

router.get("/stocks/:code/metrics", async (req, res): Promise<void> => {
  const code = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
  const metrics = await getStockMetrics(code);
  if (!metrics) {
    res.status(404).json({ error: "Stock not found" });
    return;
  }
  res.json(metrics);
});

export default router;
