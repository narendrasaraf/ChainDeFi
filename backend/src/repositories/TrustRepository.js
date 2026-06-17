'use strict';

class TrustRepository {
    constructor(trustHistoryModel) {
        this.model = trustHistoryModel;
    }

    async findByUser(userId) {
        return this.model.find({ user: userId }).sort({ createdAt: -1 });
    }

    async create(data) {
        return this.model.create(data);
    }
}

module.exports = TrustRepository;
