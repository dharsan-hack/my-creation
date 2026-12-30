const mongoose = require('mongoose');

const IssueReportSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: [true, 'Reporter user ID is required'],
            index: true
        },
        issueName: {
            type: String,
            required: [true, 'Issue name is required'],
            trim: true,
            maxlength: [140, 'Issue name cannot exceed 140 characters']
        },
        description: {
            type: String,
            required: [true, 'Issue description is required'],
            trim: true,
            maxlength: [2000, 'Issue description cannot exceed 2000 characters']
        },
        status: {
            type: String,
            enum: ['open', 'in-progress', 'resolved'],
            default: 'open',
            index: true
        }
    },
    {
        timestamps: true,
        collection: 'issue_reports'
    }
);

IssueReportSchema.index({ createdAt: -1 });

module.exports = mongoose.model('IssueReport', IssueReportSchema);
