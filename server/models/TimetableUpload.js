const mongoose = require('mongoose');

// One document per uploaded class timetable (e.g. "MCA Sem 3 Sec A")
const EntrySchema = new mongoose.Schema({
    kind: { type: String, enum: ['CLASS', 'EVENT'], required: true },
    day: { type: Number, required: true },
    start: { type: String, required: true }, // HH:mm
    end: { type: String, required: true },
    course: { type: String, default: '' },
    courseName: { type: String, default: '' },
    faculty: { type: String, default: '' },
    room: { type: String, default: '' },
    batch: { type: String, default: '' },
    title: { type: String, default: '' }
}, { _id: false });

const TimetableUploadSchema = new mongoose.Schema({
    label: { type: String, required: true, unique: true },
    program: String,
    semesterNo: Number,
    section: String,
    classroom: String,
    effectiveFrom: String,
    academicYear: String,
    filename: String,
    startDate: String,
    endDate: String,
    courses: [{ _id: false, code: String, name: String, faculty: String }],
    entries: [EntrySchema],
    uploaded_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

module.exports = mongoose.model('TimetableUpload', TimetableUploadSchema);
