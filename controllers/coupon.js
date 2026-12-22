const mongoose = require('mongoose')
const Coupon = require('../models/coupon')
const ErrorHandler = require('../utils/errorHandler')
const AsyncHandler = require('express-async-handler')

// Keep only valid, unique ObjectId strings
const cleanProductIds = (products) => {
	if (!Array.isArray(products)) return []
	const ids = products
		.map((p) => (p && typeof p === 'object' ? p._id : p))
		.filter((id) => id && mongoose.Types.ObjectId.isValid(String(id)))
		.map(String)
	return [...new Set(ids)]
}

// Admin: list all coupons
exports.getCoupons = AsyncHandler(async (req, res) => {
	const coupons = await Coupon.find()
		.sort('-createdAt')
		.populate('products', 'name images price')
	res.status(200).json({ success: true, count: coupons.length, coupons })
})

// Admin: create a coupon
exports.createCoupon = AsyncHandler(async (req, res, next) => {
	const {
		code,
		discountType,
		discountValue,
		minOrder,
		expiresAt,
		usageLimit,
		active,
		products,
	} = req.body

	if (!code || discountValue === undefined || discountValue === null) {
		return next(new ErrorHandler('Code and discount value are required', 400))
	}

	const coupon = await Coupon.create({
		code: String(code).toUpperCase().trim(),
		discountType: discountType === 'fixed' ? 'fixed' : 'percent',
		discountValue: Number(discountValue),
		minOrder: Number(minOrder) || 0,
		expiresAt: expiresAt ? new Date(expiresAt) : undefined,
		usageLimit: Number(usageLimit) || 0,
		active: active === undefined ? true : !!active,
		products: cleanProductIds(products),
	})

	await coupon.populate('products', 'name images price')

	res.status(201).json({ success: true, coupon })
})

// Admin: delete a coupon
exports.deleteCoupon = AsyncHandler(async (req, res, next) => {
	const coupon = await Coupon.findById(req.params.id)
	if (!coupon) return next(new ErrorHandler('Coupon not found', 404))
	await coupon.deleteOne()
	res.status(200).json({ success: true, message: 'Coupon deleted' })
})

// Public: validate a coupon against a cart -> returns the discount amount.
// Body: { code, cartTotal, items: [{ product, price, quantity }] }
// When the coupon is restricted to specific products, the discount is only
// computed on the matching cart lines.
exports.validateCoupon = AsyncHandler(async (req, res, next) => {
	const { code, cartTotal, items } = req.body
	if (!code) return next(new ErrorHandler('Coupon code required', 400))

	const coupon = await Coupon.findOne({
		code: String(code).toUpperCase().trim(),
		active: true,
	})
	if (!coupon) return next(new ErrorHandler('Code promo invalide', 404))

	if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
		return next(new ErrorHandler('Code promo expiré', 400))
	}
	if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
		return next(new ErrorHandler('Code promo épuisé', 400))
	}

	const total = Number(cartTotal) || 0
	if (coupon.minOrder && total < coupon.minOrder) {
		return next(
			new ErrorHandler(`Minimum d'achat de ${coupon.minOrder} DT requis`, 400)
		)
	}

	// Amount the discount applies to: whole cart, or only eligible products
	let base = total
	let eligibleProducts = []
	const restricted = Array.isArray(coupon.products) && coupon.products.length > 0
	if (restricted) {
		const allowed = new Set(coupon.products.map(String))
		const lines = Array.isArray(items) ? items : []
		const eligible = lines.filter((it) => it && allowed.has(String(it.product)))
		if (eligible.length === 0) {
			return next(
				new ErrorHandler(
					"Ce code promo ne s'applique à aucun produit de votre panier",
					400
				)
			)
		}
		base = eligible.reduce(
			(acc, it) => acc + (Number(it.price) || 0) * (Number(it.quantity) || 0),
			0
		)
		eligibleProducts = [...new Set(eligible.map((it) => String(it.product)))]
	}

	const discount =
		coupon.discountType === 'percent'
			? (base * coupon.discountValue) / 100
			: Math.min(coupon.discountValue, base)

	res.status(200).json({
		success: true,
		coupon: {
			code: coupon.code,
			discountType: coupon.discountType,
			discountValue: coupon.discountValue,
			restricted,
		},
		eligibleProducts,
		discount: Number(discount.toFixed(2)),
	})
})
