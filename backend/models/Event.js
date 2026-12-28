const mongoose = require('mongoose');

const EVENT_CATEGORIES = [
    'Festival',
    'Birthday',
    'Milestone',
    'Celebration',
    'Travel',
    'Family',
    'Concert',
    'Conference',
    'Sports',
    'Personal',
    'Other'
];

const MEDIA_TYPES = ['image', 'video', 'audio', 'document'];
const MEDIA_PROVIDERS = ['cloudinary', 'r2', 'local', 'external'];

const MediaItemSchema = new mongoose.Schema(
    {
        url: {
            type: String,
            required: [true, 'Media URL is required'],
            trim: true
        },
        publicId: {
            type: String,
            trim: true,
            default: ''
        },
        mediaType: {
            type: String,
            enum: MEDIA_TYPES,
            default: 'image'
        },
        filename: {
            type: String,
            trim: true,
            default: ''
        },
        provider: {
            type: String,
            enum: MEDIA_PROVIDERS,
            default: 'external'
        },
        bytes: {
            type: Number,
            default: 0
        },
        format: {
            type: String,
            trim: true,
            default: ''
        }
    },
    { _id: false }
);

const EventSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: [true, 'User ownership is required'],
            index: true
        },
        title: {
            type: String,
            required: [true, 'Event title is required'],
            trim: true,
            maxlength: [140, 'Event title cannot exceed 140 characters']
        },
        category: {
            type: String,
            enum: EVENT_CATEGORIES,
            default: 'Festival'
        },
        eventDate: {
            type: Date,
            required: [true, 'Event date is required'],
            index: true
        },
        location: {
            type: String,
            trim: true,
            maxlength: [160, 'Location cannot exceed 160 characters'],
            default: ''
        },
        mood: {
            type: String,
            trim: true,
            maxlength: [40, 'Mood cannot exceed 40 characters'],
            default: ''
        },
        tags: {
            type: [String],
            default: [],
            validate: {
                validator: (arr) => arr.length <= 20,
                message: 'A maximum of 20 tags are allowed'
            }
        },
        description: {
            type: String,
            trim: true,
            maxlength: [2000, 'Description cannot exceed 2000 characters'],
            default: ''
        },
        media: {
            type: [MediaItemSchema],
            default: [],
            validate: {
                validator: (arr) => arr.length <= 30,
                message: 'A maximum of 30 media items are allowed per event'
            }
        }
    },
    {
        timestamps: true,
        collection: 'events'
    }
);

EventSchema.index({ userId: 1, eventDate: -1 });
EventSchema.index({ userId: 1, category: 1 });

const Event = mongoose.model('Event', EventSchema);
Event.EVENT_CATEGORIES = EVENT_CATEGORIES;
Event.MEDIA_TYPES = MEDIA_TYPES;

module.exports = Event;
