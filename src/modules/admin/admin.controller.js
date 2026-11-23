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
