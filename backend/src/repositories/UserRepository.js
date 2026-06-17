'use strict';

class UserRepository {
    constructor(userModel) {
        this.model = userModel;
    }

    async findById(id) {
        return this.model.findById(id);
    }

    async findByEmail(email) {
        return this.model.findOne({ email: email.toLowerCase() });
    }

    async findByWalletAddress(address) {
        return this.model.findOne({ walletAddress: address.toLowerCase() });
    }

    async findOne(query) {
        return this.model.findOne(query);
    }

    async create(data) {
        return this.model.create(data);
    }

    async update(id, data) {
        return this.model.findByIdAndUpdate(id, data, { new: true });
    }
}

module.exports = UserRepository;
