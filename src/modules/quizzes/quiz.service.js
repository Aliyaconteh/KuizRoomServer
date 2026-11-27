const QuizRepository = require("./quiz.repository");

class QuizService {

  async createQuiz({ title, description, created_by, created_by_name }) {
    if (!title) throw new Error("Quiz title is required");
    if (!created_by) throw new Error("Host authentication is required");

    return await QuizRepository.createQuiz({
      title,
      description: description ? String(description).trim() : null,
      created_by,
      created_by_name: created_by_name ? String(created_by_name).trim() : null
    });
  }

  async updateQuiz(id, updates, user) {
    if (!id) throw new Error("Quiz ID is required");
    await this.ensureQuizOwner(id, user);
    return await QuizRepository.updateQuiz(id, updates);
  }

  async deleteQuiz(id, user) {
    if (!id) throw new Error("Quiz ID is required");
    await this.ensureQuizOwner(id, user);
    return await QuizRepository.deleteQuiz(id);
  }

  async addQuestion(question, user) {
    await this.ensureQuizOwner(question.quiz_id, user);
    const sanitizedQuestion = this.sanitizeQuestion(question);
    this.validateQuestion(sanitizedQuestion);
    return await QuizRepository.addQuestion(sanitizedQuestion);
  }

  async updateQuestion(id, updates, user) {
    if (!id) throw new Error("Question ID is required");
    const question = await QuizRepository.getQuestionById(id);
    if (!question) throw new Error("Question not found");
    await this.ensureQuizOwner(question.quiz_id, user);

    if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
      throw new Error("Question updates must be an object");
    }

    const editableFields = ["question", "options", "correct_answer", "time_limit"];
    const providedFields = editableFields.filter((field) =>
      Object.prototype.hasOwnProperty.call(updates, field)
    );
    if (providedFields.length === 0) {
      throw new Error("No editable question fields provided");
    }

    const editableUpdates = Object.fromEntries(
      providedFields.map((field) => [field, updates[field]])
    );
    const sanitizedQuestion = this.sanitizeQuestion({ ...question, ...editableUpdates });
    this.validateQuestion(sanitizedQuestion);
    const sanitizedUpdates = Object.fromEntries(
      providedFields.map((field) => [field, sanitizedQuestion[field]])
    );

    return await QuizRepository.updateQuestion(id, sanitizedUpdates);
  }

  async deleteQuestion(id, user) {
    if (!id) throw new Error("Question ID is required");
    const question = await QuizRepository.getQuestionById(id);
    if (!question) throw new Error("Question not found");
    await this.ensureQuizOwner(question.quiz_id, user);
    return await QuizRepository.deleteQuestion(id);
  }

  async getQuiz(id, user) {
    await this.ensureQuizOwner(id, user);
    return await QuizRepository.getQuizWithQuestions(id);
  }

  async getAllQuizzes(user) {
    return user?.role === "super_admin"
      ? await QuizRepository.getAll()
      : await QuizRepository.getAllByOwner(user?.id);
  }

  async ensureQuizOwner(quizId, user) {
    if (!user?.id) throw new Error("Host authorization required");
    const quiz = await QuizRepository.getQuizById(quizId);
    if (!quiz) throw new Error("Quiz not found");
    if (user.role !== "super_admin" && quiz.created_by !== user.id) {
      throw new Error("You do not have permission to access this quiz");
    }
    return quiz;
  }

  validateQuestion(question) {
    if (!Array.isArray(question.options) || question.options.length < 2) {
      throw new Error("Question options must contain at least two choices");
    }

    if (!question.options.includes(question.correct_answer)) {
      throw new Error("correct_answer must match one of the provided options");
    }

    if (question.time_limit && Number(question.time_limit) < 5) {
      throw new Error("time_limit must be at least 5 seconds");
    }
  }

  sanitizeQuestion(question) {
    return {
      ...question,
      question: typeof question.question === "string" ? question.question.trim() : question.question,
      options: Array.isArray(question.options)
        ? question.options.map((option) => (typeof option === "string" ? option.trim() : option))
        : question.options,
      correct_answer:
        typeof question.correct_answer === "string" ? question.correct_answer.trim() : question.correct_answer
    };
  }
}

module.exports = new QuizService();
