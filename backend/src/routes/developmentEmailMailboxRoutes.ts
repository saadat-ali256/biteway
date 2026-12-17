import { Router } from "express";
import { getDevelopmentMailbox } from "../controllers/developmentEmailMailboxController";

const router = Router();
router.get("/", getDevelopmentMailbox);

export default router;
