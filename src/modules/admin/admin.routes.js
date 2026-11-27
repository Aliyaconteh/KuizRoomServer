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
router.get("/users/:id", (req, res) => AdminController.getUserDetails(req, res));
router.get("/overview", (req, res) => AdminController.getOverview(req, res));
router.get("/rooms/active", (req, res) => AdminController.listActiveRooms(req, res));
router.post("/rooms/:roomCode/terminate", (req, res) => AdminController.terminateRoom(req, res));
router.get("/synchronization-logs", (req, res) => AdminController.listSynchronizationLogs(req, res));
router.post("/users", (req, res) => AdminController.addUser(req, res));
router.patch("/users/:id/suspension", (req, res) => AdminController.setUserSuspended(req, res));
router.delete("/users/:id", (req, res) => AdminController.deleteUser(req, res));
router.get("/quizzes", (req, res) => AdminController.listQuizzes(req, res));
router.get("/quizzes/:id", (req, res) => AdminController.getQuizDetails(req, res));
router.delete("/quizzes/:id", (req, res) => AdminController.deleteQuiz(req, res));
router.post("/researchers", (req, res) => AdminController.addResearcher(req, res));
router.delete("/researchers/:id", (req, res) => AdminController.removeResearcher(req, res));

module.exports = router;
