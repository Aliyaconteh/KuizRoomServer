const AdminService = require("./admin.service");

class AdminController {
  async listUsers(req, res) {
    try {
      const users = await AdminService.listUsers();
      return res.json({ success: true, data: users });
    } catch (error) {
      console.error("[ADMIN_LIST_USERS] Failed to load users:", error);
      return res.status(500).json({ success: false, message: "Unable to load users" });
    }
  }

  async listQuizzes(req, res) {
    try {
      const quizzes = await AdminService.listQuizzes();
      return res.json({ success: true, data: quizzes });
    } catch (error) {
      console.error("[ADMIN_LIST_QUIZZES] Failed to load quizzes:", error);
      return res.status(500).json({ success: false, message: "Unable to load quizzes" });
    }
  }

  async addUser(req, res) {
    try {
      const user = await AdminService.addUser(req.body || {});
      return res.status(201).json({ success: true, data: user });
    } catch (error) {
      const status = error.status || 500;
      if (status === 500) console.error("[ADMIN_ADD_USER] Failed to create user:", error);
      return res.status(status).json({
        success: false,
        message: status === 500 ? "Unable to create user account" : error.message
      });
    }
  }

  async setUserSuspended(req, res) {
    try {
      const user = await AdminService.setUserSuspended(
        req.params.id,
        req.body?.is_suspended,
        req.user
      );
      return res.json({ success: true, data: user });
    } catch (error) {
      const status = error.status || 500;
      if (status === 500) console.error("[ADMIN_SET_USER_SUSPENDED] Failed to update user:", error);
      return res.status(status).json({
        success: false,
        message: status === 500 ? "Unable to update user account" : error.message
      });
    }
  }

  async deleteUser(req, res) {
    try {
      const result = await AdminService.deleteUser(req.params.id, req.user);
      return res.json({ success: true, data: result });
    } catch (error) {
      const status = error.status || 500;
      if (status === 500) console.error("[ADMIN_DELETE_USER] Failed to delete user:", error);
      return res.status(status).json({
        success: false,
        message: status === 500 ? "Unable to delete user account" : error.message
      });
    }
  }

  async addResearcher(req, res) {
    try {
      const user = await AdminService.addResearcher(req.body?.email);
      return res.status(201).json({ success: true, data: user });
    } catch (error) {
      const status = error.status || 500;
      if (status === 500) console.error("[ADMIN_ADD_RESEARCHER] Failed to add researcher:", error);
      return res.status(status).json({
        success: false,
        message: status === 500 ? "Unable to grant researcher access" : error.message
      });
    }
  }

  async removeResearcher(req, res) {
    try {
      const user = await AdminService.removeResearcher(req.params.id);
      return res.json({ success: true, data: user });
    } catch (error) {
      const status = error.status || 500;
      if (status === 500) console.error("[ADMIN_REMOVE_RESEARCHER] Failed to remove researcher:", error);
      return res.status(status).json({
        success: false,
        message: status === 500 ? "Unable to remove researcher access" : error.message
      });
    }
  }
}

module.exports = new AdminController();
