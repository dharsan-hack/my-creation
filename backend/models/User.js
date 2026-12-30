const mongoose = require('mongoose');

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const UserSchema = new mongoose.Schema({
    name: {
        type: String,
        required: [true, 'Name is required'],
        trim: true,
        minlength: [2, 'Name must be at least 2 characters long'],
        maxlength: [80, 'Name cannot exceed 80 characters']
    },
    email: {
        type: String,
        required: [true, 'Email address is required'],
        unique: true,
        index: true,
        trim: true,
        lowercase: true,
        match: [emailRegex, 'Please enter a valid email address']
    },
    passwordHash: {
        type: String,
        required: [true, 'Password hash is required'],
        select: false
    },
    avatar: {
        type: String,
        default: ''
    },
    role: {
        type: String,
        enum: ['user', 'admin'],
        default: 'user',
        index: true
    },
    isActive: {
        type: Boolean,
        default: true
    },
    emailVerified: {
        type: Boolean,
        default: false
    },
    acceptedTermsAt: {
        type: Date,
        default: null
    },
    acceptedTermsVersion: {
        type: String,
        default: ''
    },
    eventsCreatedCount: {
        type: Number,
        default: 0,
        min: 0
    },
    verificationTokenHash: {
        type: String,
        default: null,
        select: false
    },
    verificationExpires: {
        type: Date,
        default: null,
        select: false
    },
    emailOtpHash: {
        type: String,
        default: null,
        select: false
    },
    emailOtpExpires: {
        type: Date,
        default: null,
        select: false
    },
    totpEnabled: {
        type: Boolean,
        default: false
    },
    totpSecret: {
        type: String,
        default: null,
        select: false
    },
    totpTempSecret: {
        type: String,
        default: null,
        select: false
    },
    resetPasswordTokenHash: {
        type: String,
        default: null,
        select: false
    },
    resetPasswordExpires: {
        type: Date,
        default: null,
        select: false
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model('User', UserSchema);
