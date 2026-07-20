import { Router, type IRouter } from "express";
import healthRouter from "./health";
import dashboardRouter from "./dashboard";
import watchlistRouter from "./watchlist";
import groupsRouter from "./groups";
import screeningRouter from "./screening";
import researchRouter from "./research";
import frameworksRouter from "./frameworks";
import alertsRouter from "./alerts";
import historyRouter from "./history";
import profileRouter from "./profile";
import settingsRouter from "./settings";
import stocksRouter from "./stocks";
import chatRouter from "./chat";
import tongtianxiaoRouter from "./tongtianxiao";
import wikiRouter from "./wiki";
import { mcpRouter } from "./mcp";

const router: IRouter = Router();

router.use(healthRouter);
router.use(dashboardRouter);
router.use(watchlistRouter);
router.use(groupsRouter);
router.use(screeningRouter);
router.use(researchRouter);
router.use(frameworksRouter);
router.use(alertsRouter);
router.use(historyRouter);
router.use(profileRouter);
router.use(settingsRouter);
router.use(stocksRouter);
router.use(chatRouter);
router.use(tongtianxiaoRouter);
router.use(wikiRouter);
router.use(mcpRouter);

export default router;
