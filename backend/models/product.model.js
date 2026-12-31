const mongoose = require('mongoose');

const createSlug = (value = '') =>
    value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

const productSchema = new mongoose.Schema({
    productName: { type: String, required: true },
    slug: { type: String, unique: true, sparse: true },
    description: { type: String },
    imageLink: { type: String },
    productType: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'ProductType',
        required: true
    },
    quantity: { type: Number, default: 100 },
    price: { type: Number, required: true },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

productSchema.pre('validate', function (next) {
    if (this.productName && !this.slug) {
        this.slug = createSlug(this.productName);
    }
    next();
});

productSchema.virtual('urlSlug').get(function () {
    return this.slug || createSlug(this.productName);
});

productSchema.set('toJSON', { virtuals: true });

module.exports = mongoose.model('Product', productSchema);
