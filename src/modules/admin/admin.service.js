const { supabaseAdmin } = require("../../config/supabase.config");

const SUPER_ADMIN_EMAIL = "officialkuizroom@gmail.com";

class AdminService {
  async listUsers() {
    const { data, error } = await supabaseAdmin
      .from("users")
      .select("id, username, email, role, created_at")
      .order("created_at", { ascending: false });

    if (error) throw error;

    return data.map((user) => ({
      ...user,
      role: user.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL ? "super_admin" : user.role
    }));
  }

  async addResearcher(email) {
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      const error = new Error("Enter a valid email address");
      error.status = 400;
      throw error;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail === SUPER_ADMIN_EMAIL) {
      const error = new Error("The system administrator cannot be added as a researcher");
      error.status = 400;
      throw error;
    }

    const { data: user, error: lookupError } = await supabaseAdmin
      .from("users")
      .select("id, email, role")
      .eq("email", normalizedEmail)
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (!user) {
      const error = new Error("No account exists for this email. Ask the person to register first.");
      error.status = 404;
      throw error;
    }
    if (user.role !== "host" && user.role !== "researcher") {
      const error = new Error("Only a host account can be granted researcher access");
      error.status = 400;
      throw error;
    }

    const { data, error } = await supabaseAdmin
      .from("users")
      .update({ role: "researcher" })
      .eq("id", user.id)
      .select("id, username, email, role, created_at")
      .single();

    if (error) throw error;
    return data;
  }

  async removeResearcher(userId) {
    if (typeof userId !== "string" || !userId.trim()) {
      const error = new Error("A user ID is required");
      error.status = 400;
      throw error;
    }

    const { data: user, error: lookupError } = await supabaseAdmin
      .from("users")
      .select("id, email, role")
      .eq("id", userId)
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (!user || user.role !== "researcher" || user.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
      const error = new Error("Researcher account not found");
      error.status = 404;
      throw error;
    }

    const { data, error } = await supabaseAdmin
      .from("users")
      .update({ role: "host" })
      .eq("id", userId)
      .eq("role", "researcher")
      .select("id, username, email, role, created_at")
      .single();

    if (error) throw error;
    return data;
  }
}

module.exports = new AdminService();
