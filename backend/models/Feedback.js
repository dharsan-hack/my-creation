const mongoose = require('mongoose');

const FeedbackSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: [true, 'User ID is required'],
            index: true
        },
        rating: {
            type: Number,
            required: [true, 'App rating is required'],
            min: [1, 'Rating must be between 1 and 5'],
            max: [5, 'Rating must be between 1 and 5']
        },
        suggestions: {
            type: String,
            trim: true,
            maxlength: [1000, 'Suggestions cannot exceed 1000 characters'],
            default: ''
        },
        improvements: {
            type: String,
            trim: true,
            maxlength: [1000, 'Improvements cannot exceed 1000 characters'],
            default: ''
        },
        requestedFeatures: {
            type: String,
            trim: true,
            maxlength: [1000, 'Feature requests cannot exceed 1000 characters'],
            default: ''
        },
        eventCountAtSubmit: {
            type: Number,
            default: 0
        }
    },
    {
        timestamps: true,
        collection: 'feedback'
    }
);

FeedbackSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Feedback', FeedbackSchema);
