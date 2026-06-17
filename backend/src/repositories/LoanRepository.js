'use strict';

class LoanRepository {
    constructor(loanRequestModel, lenderAdModel) {
        this.loanRequestModel = loanRequestModel;
        this.lenderAdModel = lenderAdModel;
    }

    // --- LoanRequest Queries ---
    async findRequestById(id) {
        return this.loanRequestModel.findById(id);
    }

    async findRequests(query = {}) {
        return this.loanRequestModel.find(query);
    }

    async createRequest(data) {
        return this.loanRequestModel.create(data);
    }

    async updateRequest(id, data) {
        return this.loanRequestModel.findByIdAndUpdate(id, data, { new: true });
    }

    // --- LenderAd Queries ---
    async findAdById(id) {
        return this.lenderAdModel.findById(id);
    }

    async findAds(query = {}) {
        return this.lenderAdModel.find(query);
    }

    async createAd(data) {
        return this.lenderAdModel.create(data);
    }

    async updateAd(id, data) {
        return this.lenderAdModel.findByIdAndUpdate(id, data, { new: true });
    }
}

module.exports = LoanRepository;
