const express = require("express");
const authMiddleware = require("../../middlewares/auth.middleware");
const AdminController = require("./admin.controller");

const router = express.Router();

router.use(authMiddleware);
router.use((req, res, next) => {
  if (req.user?.role !== "super_admin") {
    return res.status(403).json({ success: false, message: "Super admin access required" });
  }
  return next();
});

router.get("/users", (req, res) => AdminController.listUsers(req, res));
router.post("/researchers", (req, res) => AdminController.addResearcher(req, res));
router.delete("/researchers/:id", (req, res) => AdminController.removeResearcher(req, res));

module.exports = router;
