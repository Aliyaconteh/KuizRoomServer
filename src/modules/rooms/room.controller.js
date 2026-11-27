const RoomService = require("./room.service");

class RoomController {

  async createRoom(req, res) {
    try {
      const hostId = req.user?.id;
      const { quizId } = req.body;

      if (!hostId || !quizId) {
        return res.status(400).json({
          success: false,
          message: "Authenticated host and quizId are required"
        });
      }

      const room = await RoomService.createRoom(hostId, quizId, {}, req.user);

      res.json({
        success: true,
        data: room
      });

    } catch (err) {
      res.status(500).json({
        success: false,
        message: err.message
      });
    }
  }

  async joinRoom(req, res) {
    try {
      const { roomCode, player } = req.body;

      const room = await RoomService.joinRoom(roomCode, player);

      res.json({
        success: true,
        data: room
      });

    } catch (err) {
      res.status(500).json({
        success: false,
        message: err.message
      });
    }
  }
}

module.exports = new RoomController();