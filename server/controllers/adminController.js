const Resource = require('../models/Resource');
const Booking = require('../models/Booking');
const Timetable = require('../models/Timetable');
const User = require('../models/User');
const TimetableUpload = require('../models/TimetableUpload');
const { parseTimetableWorkbook, detectClashes, roomKey } = require('../services/timetableParser');

const addTimetable = async (req, res) => {
    const { resource_id, day_of_week, start_time, end_time, semester, subject, teacher } = req.body;
    try {
        const newEntry = await Timetable.create({
            resource: resource_id,
            day_of_week,
            start_time,
            end_time,
            semester,
            subject,
            teacher: teacher || ''
        });

        const resObj = newEntry.toJSON();
        resObj.id = newEntry._id.toString();
        res.status(201).json(resObj);
    } catch (err) {
        console.error('addTimetable error:', err);
        res.status(500).json({ error: 'Failed to insert timetable entry' });
    }
};

const blockResource = async (req, res) => {
    const { resource_id, start_time, end_time, purpose } = req.body;
    try {
        const newBooking = await Booking.create({
            resource: resource_id,
            user: req.user.id,
            start_time,
            end_time,
            purpose: purpose || 'Maintenance/Blocked',
            status: 'BLOCKED'
        });

        const resObj = newBooking.toJSON();
        resObj.id = newBooking._id.toString();
        res.status(201).json(resObj);
    } catch (err) {
        console.error('blockResource error:', err);
        res.status(500).json({ error: 'Failed to block resource' });
    }
};

const syncTimetable = async (req, res) => {
    const { startDate, endDate } = req.body;
    try {
        const timetable = await Timetable.find();
        const start = new Date(startDate);
        const end = new Date(endDate);
        let count = 0;

        for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
            const dayOfWeek = d.getDay();
            const entries = timetable.filter(e => e.day_of_week === dayOfWeek);

            for (const entry of entries) {
                const bStart = new Date(d);
                const [sH, sM] = entry.start_time.split(':');
                bStart.setHours(parseInt(sH, 10), parseInt(sM, 10), 0, 0);

                const bEnd = new Date(d);
                const [eH, eM] = entry.end_time.split(':');
                bEnd.setHours(parseInt(eH, 10), parseInt(eM, 10), 0, 0);

                const conflict = await Booking.findOne({
                    resource: entry.resource,
                    status: { $ne: 'CANCELLED' },
                    start_time: { $lt: bEnd },
                    end_time: { $gt: bStart }
                });

                if (!conflict) {
                    await Booking.create({
                        resource: entry.resource,
                        user: req.user.id,
                        start_time: bStart,
                        end_time: bEnd,
                        purpose: `${entry.subject} (${entry.teacher || 'Class'})`,
                        semester: entry.semester,
                        subject: entry.subject,
                        teacher: entry.teacher || '',
                        status: 'TIMETABLE'
                    });
                    count++;
                }
            }
        }
        res.json({ message: `Successfully generated ${count} bookings from timetable.` });
    } catch (err) {
        console.error('syncTimetable error:', err);
        res.status(500).json({ error: 'Failed to sync timetable' });
    }
};

const uploadTimetableExcel = async (req, res) => {
    const files = req.files || (req.file ? [req.file] : []);
    if (files.length === 0) {
        return res.status(400).json({ error: 'Please select one or more Excel timetable files to upload.' });
    }

    const { startDate, endDate } = req.body;
    const force = String(req.body.force || '').toLowerCase() === 'true';

    if (!startDate || !endDate) {
        return res.status(400).json({ error: 'Please specify the Semester Start Date and End Date.' });
    }
    const [sy, sm, sd] = startDate.split('-').map(Number);
    const [ey, em, ed] = endDate.split('-').map(Number);
    const startSemDate = new Date(sy, sm - 1, sd);
    const endSemDate = new Date(ey, em - 1, ed);
    if (isNaN(startSemDate.getTime()) || isNaN(endSemDate.getTime()) || startSemDate > endSemDate) {
        return res.status(400).json({ error: 'Invalid Semester Duration Date Range.' });
    }

    try {
        // 1. Parse every file
        const fileResults = files.map(f => {
            const parsed = parseTimetableWorkbook(f.buffer, f.originalname);
            return { filename: f.originalname, ...parsed };
        });
        const fileInfo = fileResults.map(r => ({ filename: r.filename, label: r.timetable ? r.timetable.label : null, errors: r.errors, warnings: r.warnings }));

        if (fileResults.some(r => !r.timetable)) {
            return res.status(400).json({
                error: 'Some files do not follow the timetable format. Nothing was uploaded.',
                files: fileInfo
            });
        }

        const uploaded = fileResults.map(r => r.timetable);
        const labels = uploaded.map(t => t.label);
        const dupLabels = labels.filter((l, i) => labels.indexOf(l) !== i);
        if (dupLabels.length > 0) {
            return res.status(400).json({ error: `More than one file is for "${dupLabels[0]}". Upload one file per semester & section.`, files: fileInfo });
        }

        // 2. Clash check: new files vs each other AND vs already-uploaded timetables
        //    (a stored timetable with the same label is being replaced, so it is excluded)
        const existing = await TimetableUpload.find({ label: { $nin: labels } }).lean();
        const clashes = detectClashes([...existing, ...uploaded]);

        if (clashes.length > 0 && !force) {
            return res.status(409).json({
                error: `${clashes.length} clash(es) found between the timetables. Nothing was uploaded.`,
                clashes,
                files: fileInfo
            });
        }

        // 3. Resolve rooms -> resources
        const resources = await Resource.find();
        const resourceByKey = new Map();
        resources.forEach(r => resourceByKey.set(roomKey(r.name), r));

        // 4. Replace previous versions, then store
        await Timetable.deleteMany({ semester: { $in: labels } });
        await Booking.deleteMany({ status: 'TIMETABLE', semester: { $in: labels } });
        await TimetableUpload.deleteMany({ label: { $in: labels } });

        const summaries = [];
        const warnings = [];
        const slotDocs = [];
        const bookingPlans = [];

        for (const tt of uploaded) {
            await TimetableUpload.create({ ...tt, startDate, endDate, uploaded_by: req.user.id });
            let slots = 0;
            for (const e of tt.entries) {
                if (e.kind !== 'CLASS') continue;
                const resource = resourceByKey.get(e.room);
                if (!resource) {
                    warnings.push(`${tt.label}: room "${e.room}" (${e.course}) does not exist in Resources, so no booking was created for it.`);
                    continue;
                }
                const subject = e.courseName || e.course;
                slotDocs.push({
                    resource: resource._id, day_of_week: e.day,
                    start_time: `${e.start}:00`, end_time: `${e.end}:00`,
                    semester: tt.label, subject: e.batch ? `${subject} (${e.batch})` : subject, teacher: e.faculty
                });
                bookingPlans.push({ resource: resource._id, entry: e, semester: tt.label, subject });
                slots++;
            }
            summaries.push({
                label: tt.label, filename: tt.filename, classroom: tt.classroom,
                classSlots: slots, events: tt.entries.filter(e => e.kind === 'EVENT').length,
                courses: tt.courses.length
            });
        }
        if (slotDocs.length) await Timetable.insertMany(slotDocs);

        // 5. Generate dated bookings for the semester (conflict check done in memory)
        const resourceIds = [...new Set(bookingPlans.map(p => String(p.resource)))];
        const rangeEnd = new Date(endSemDate); rangeEnd.setDate(rangeEnd.getDate() + 1);
        const busy = await Booking.find({
            resource: { $in: resourceIds },
            status: { $nin: ['CANCELLED', 'REJECTED'] },
            start_time: { $lt: rangeEnd }, end_time: { $gt: startSemDate }
        }).lean();
        const busyByResource = new Map();
        busy.forEach(b => {
            const k = String(b.resource);
            if (!busyByResource.has(k)) busyByResource.set(k, []);
            busyByResource.get(k).push({ s: new Date(b.start_time).getTime(), e: new Date(b.end_time).getTime(), subject: b.subject });
        });

        const newBookings = [];
        let conflictCount = 0;
        let sharedCount = 0;
        for (let d = new Date(startSemDate); d <= endSemDate; d.setDate(d.getDate() + 1)) {
            const dow = d.getDay();
            for (const p of bookingPlans) {
                if (p.entry.day !== dow) continue;
                const [sh, sMin] = p.entry.start.split(':').map(Number);
                const [eh, eMin] = p.entry.end.split(':').map(Number);
                const bStart = new Date(d); bStart.setHours(sh, sMin, 0, 0);
                const bEnd = new Date(d); bEnd.setHours(eh, eMin, 0, 0);
                const key = String(p.resource);
                const list = busyByResource.get(key) || [];
                const hit = list.find(x => x.s < bEnd.getTime() && x.e > bStart.getTime());
                if (hit) {
                    if (hit.subject === p.subject) sharedCount++; else conflictCount++;
                    continue;
                }
                list.push({ s: bStart.getTime(), e: bEnd.getTime(), subject: p.subject });
                busyByResource.set(key, list);
                newBookings.push({
                    resource: p.resource, user: req.user.id, start_time: bStart, end_time: bEnd,
                    purpose: p.entry.faculty ? `${p.subject} - ${p.entry.faculty}` : p.subject,
                    semester: p.semester, subject: p.subject, teacher: p.entry.faculty, status: 'TIMETABLE'
                });
            }
        }
        if (newBookings.length) await Booking.insertMany(newBookings);

        fileResults.forEach((r, i) => { summaries[i].warnings = r.warnings; });

        res.json({
            message: `Uploaded ${uploaded.length} timetable(s): ${labels.join(', ')}. Created ${newBookings.length} classroom/lab bookings.`,
            timetables: summaries,
            timetableEntriesParsed: slotDocs.length,
            bookingsCreated: newBookings.length,
            conflictsSkipped: conflictCount,
            sharedSessionsMerged: sharedCount,
            clashes,
            warnings
        });
    } catch (err) {
        console.error('Upload timetable excel error:', err);
        res.status(500).json({ error: err.message || 'Failed to process timetable Excel file' });
    }
};

// Full timetable layouts (as uploaded from Excel) so the client can draw them in the same grid format
const getTimetableLayouts = async (req, res) => {
    try {
        const docs = await TimetableUpload.find().sort({ semesterNo: 1, section: 1 }).lean();
        res.json(docs.map(({ _id, __v, uploaded_by, ...rest }) => ({ id: String(_id), ...rest })));
    } catch (err) {
        console.error('getTimetableLayouts error:', err);
        res.status(500).json({ error: 'Failed to fetch timetable layouts' });
    }
};

// Re-check every stored timetable against each other
const getTimetableClashes = async (req, res) => {
    try {
        const stored = await TimetableUpload.find().lean();
        res.json({
            timetables: stored.map(t => t.label).sort(),
            clashes: detectClashes(stored)
        });
    } catch (err) {
        console.error('getTimetableClashes error:', err);
        res.status(500).json({ error: 'Failed to check timetable clashes' });
    }
};

const seedData = async (req, res) => {
    try {
        await Booking.deleteMany({});
        await Timetable.deleteMany({});
        await TimetableUpload.deleteMany({});
        res.json({ message: 'Database seeded and reset successfully' });
    } catch (err) {
        console.error('seedData error:', err);
        res.status(500).json({ error: 'Seed failed' });
    }
};

const getUsers = async (req, res) => {
    try {
        const users = await User.find({}, { password_hash: 0 }).sort({ created_at: -1 });
        res.json(users);
    } catch (err) {
        console.error('getUsers error:', err);
        res.status(500).json({ error: 'Failed to fetch users' });
    }
};

const deleteUser = async (req, res) => {
    try {
        const { id } = req.params;
        if (id === req.user.id) {
            return res.status(400).json({ error: 'Cannot delete your own admin account.' });
        }
        await User.findByIdAndDelete(id);
        res.json({ message: 'User deleted successfully' });
    } catch (err) {
        console.error('deleteUser error:', err);
        res.status(500).json({ error: 'Failed to delete user' });
    }
};

const getTimetables = async (req, res) => {
    try {
        const timetables = await Timetable.find().populate('resource').sort({ semester: 1, day_of_week: 1, start_time: 1 });
        
        // Group by semester
        const semGroups = {};
        for (const entry of timetables) {
            const sem = entry.semester || 'General';
            if (!semGroups[sem]) {
                semGroups[sem] = {
                    semester: sem,
                    slotsCount: 0,
                    subjects: new Set(),
                    resources: new Set(),
                    firstCreated: entry.created_at,
                    entries: []
                };
            }
            semGroups[sem].slotsCount++;
            if (entry.subject) semGroups[sem].subjects.add(entry.subject);
            if (entry.resource?.name) semGroups[sem].resources.add(entry.resource.name);
            semGroups[sem].entries.push(entry);
        }

        const summary = [];
        for (const sem of Object.keys(semGroups)) {
            const grp = semGroups[sem];
            const bookingsCount = await Booking.countDocuments({ status: 'TIMETABLE', semester: sem });
            summary.push({
                semester: sem,
                slotsCount: grp.slotsCount,
                bookingsCount,
                subjects: Array.from(grp.subjects),
                resources: Array.from(grp.resources),
                createdAt: grp.firstCreated,
                entries: grp.entries
            });
        }

        const totalTimetableBookings = await Booking.countDocuments({ status: 'TIMETABLE' });

        res.json({
            totalEntries: timetables.length,
            totalBookings: totalTimetableBookings,
            timetables: summary
        });
    } catch (err) {
        console.error('getTimetables error:', err);
        res.status(500).json({ error: 'Failed to fetch timetables' });
    }
};

const deleteTimetableSemester = async (req, res) => {
    const semParam = req.params.semester || req.query.semester || req.body?.semester;
    const semester = semParam ? decodeURIComponent(semParam).trim() : null;
    try {
        if (!semester) {
            return res.status(400).json({ error: 'Semester name is required.' });
        }

        // Delete Timetable slot entries for this semester
        const ttResult = await Timetable.deleteMany({ semester });
        await TimetableUpload.deleteMany({ label: semester });
        
        // Delete all auto-generated bookings with status TIMETABLE and this semester
        const bResult = await Booking.deleteMany({ 
            status: 'TIMETABLE', 
            semester 
        });

        res.json({
            message: `Timetable '${semester}' deleted successfully. Removed ${ttResult.deletedCount} weekly timetable slots and ${bResult.deletedCount} auto-generated classroom bookings.`,
            deletedTimetableSlots: ttResult.deletedCount,
            deletedBookings: bResult.deletedCount,
            semester
        });
    } catch (err) {
        console.error('deleteTimetableSemester error:', err);
        res.status(500).json({ error: 'Failed to delete timetable' });
    }
};

const deleteAllTimetables = async (req, res) => {
    try {
        const ttResult = await Timetable.deleteMany({});
        await TimetableUpload.deleteMany({});
        const bResult = await Booking.deleteMany({ status: 'TIMETABLE' });

        res.json({
            message: `All timetables deleted. Removed ${ttResult.deletedCount} weekly slots and ${bResult.deletedCount} auto-generated classroom bookings.`,
            deletedTimetableSlots: ttResult.deletedCount,
            deletedBookings: bResult.deletedCount
        });
    } catch (err) {
        console.error('deleteAllTimetables error:', err);
        res.status(500).json({ error: 'Failed to delete all timetables' });
    }
};

module.exports = { 
    addTimetable, 
    blockResource, 
    syncTimetable, 
    uploadTimetableExcel,
    getTimetableClashes,
    getTimetableLayouts,
    seedData, 
    getUsers, 
    deleteUser,
    getTimetables,
    deleteTimetableSemester,
    deleteAllTimetables
};

