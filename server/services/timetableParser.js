/**
 * Parses a class timetable laid out like the official RV College "Class TimeTable"
 * sheet (see server/samples/Timetable_Format_Demo.xlsx) and detects clashes
 * between one or more parsed timetables.
 */
const xlsx = require('xlsx');

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };

const COURSE_CODE = /^[A-Z]{2,4}\d{2,4}[A-Z0-9]*$/i;

const pad = (n) => String(n).padStart(2, '0');
const toHHmm = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
const fmt12 = (mins) => {
    const h = Math.floor(mins / 60);
    return `${((h + 11) % 12) + 1}:${pad(mins % 60)} ${h >= 12 ? 'PM' : 'AM'}`;
};
const toMins = (hhmm) => {
    const [h, m] = hhmm.split(':');
    return parseInt(h, 10) * 60 + parseInt(m, 10);
};

const parseDay = (txt) => {
    const t = String(txt || '').trim().toLowerCase();
    if (!t) return null;
    const idx = DAYS.findIndex((d) => d === t || (t.length >= 3 && d.startsWith(t)));
    return idx >= 0 ? idx : null;
};

// "9:00 – 10:00" / "1:30-2:30" -> { start, end } in minutes. Hours < 8 are PM.
const parseTimeRange = (txt) => {
    const m = String(txt || '').match(/(\d{1,2})[:.](\d{2})\s*(?:–|—|-|to)\s*(\d{1,2})[:.](\d{2})/i);
    if (!m) return null;
    const fix = (h) => (h < 8 ? h + 12 : h);
    return { start: fix(parseInt(m[1], 10)) * 60 + parseInt(m[2], 10), end: fix(parseInt(m[3], 10)) * 60 + parseInt(m[4], 10) };
};

// Normalise any room spelling to a canonical key: MCA210 -> MC210, L3 -> LAB3, "Lab 3" -> LAB3
const roomKey = (raw) => {
    let r = String(raw || '').toUpperCase().replace(/[\s_-]+/g, '');
    if (!r) return '';
    let m = r.match(/^MCA?(\d+)$/);
    if (m) return `MC${m[1]}`;
    m = r.match(/^L(?:AB)?(\d+)$/);
    if (m) return `LAB${m[1]}`;
    return r;
};

const facultyKey = (name) =>
    String(name || '')
        .toLowerCase()
        .replace(/\b(dr|prof|mr|mrs|ms)\b\.?/g, '')
        .replace(/[^a-z]/g, '');

const semesterNumber = (raw) => {
    const t = String(raw || '').trim().toUpperCase();
    if (ROMAN[t]) return ROMAN[t];
    const m = t.match(/\d+/);
    return m ? parseInt(m[0], 10) : null;
};

/**
 * Parse one workbook buffer. Returns { timetable, errors, warnings }.
 * `timetable` is null when errors prevent a usable result.
 */
const parseTimetableWorkbook = (buffer, filename = 'timetable') => {
    const errors = [];
    const warnings = [];

    let workbook;
    try {
        workbook = xlsx.read(buffer, { type: 'buffer' });
    } catch (e) {
        return { timetable: null, errors: [`Could not read file: ${e.message}`], warnings };
    }

    // Locate the sheet containing the grid header ("DAY / TIME")
    let ws = null;
    let headerRow = -1;
    let dayCol = -1;
    let range = null;
    const cellVal = (sheet, r, c) => {
        const cell = sheet[xlsx.utils.encode_cell({ r, c })];
        return cell && cell.v !== undefined && cell.v !== null ? String(cell.v).replace(/\r/g, '').trim() : '';
    };

    for (const name of workbook.SheetNames) {
        const sheet = workbook.Sheets[name];
        if (!sheet['!ref']) continue;
        const rg = xlsx.utils.decode_range(sheet['!ref']);
        for (let r = rg.s.r; r <= rg.e.r && headerRow < 0; r++) {
            for (let c = rg.s.c; c <= rg.e.c; c++) {
                if (/^day\s*\/?\s*time/i.test(cellVal(sheet, r, c))) {
                    ws = sheet; headerRow = r; dayCol = c; range = rg;
                    break;
                }
            }
        }
        if (ws) break;
    }

    if (!ws) {
        return { timetable: null, errors: ['Could not find the timetable grid. The sheet must contain a header cell "DAY / TIME" (download the demo format).'], warnings };
    }

    // Resolve merged cells: any cell inside a merge returns the top-left value
    const merges = ws['!merges'] || [];
    const mergeAt = (r, c) => merges.findIndex((m) => r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c);
    const resolve = (r, c) => {
        const mi = mergeAt(r, c);
        if (mi >= 0) {
            const m = merges[mi];
            return { text: cellVal(ws, m.s.r, m.s.c), key: `m${mi}` };
        }
        return { text: cellVal(ws, r, c), key: `c${r}_${c}` };
    };

    // ---- Header meta (rows above the grid) ----
    const meta = {};
    const metaLabels = [
        ['program', /^program/i],
        ['semester', /^sem/i],
        ['section', /^section/i],
        ['classroom', /^class\s*room/i],
        ['effectiveFrom', /^(effective|w\.?e\.?f)/i],
        ['academicYear', /^academic/i]
    ];
    for (let r = range.s.r; r < headerRow; r++) {
        for (let c = range.s.c; c <= range.e.c; c++) {
            const t = cellVal(ws, r, c);
            if (!t) continue;
            for (const [key, re] of metaLabels) {
                if (!meta[key] && re.test(t)) {
                    // value = next non-empty cell to the right (same row)
                    for (let cc = c + 1; cc <= range.e.c; cc++) {
                        const v = resolve(r, cc).text;
                        if (v) { meta[key] = v; break; }
                    }
                }
            }
        }
    }

    const semNo = semesterNumber(meta.semester);
    const section = String(meta.section || '').trim().toUpperCase().replace(/^SEC(TION)?\.?\s*/, '');
    const classroom = roomKey(meta.classroom);
    if (!semNo) errors.push('Header is missing "Semester" (e.g. 3 or III).');
    if (!section) errors.push('Header is missing "Section" (e.g. A or B).');
    if (!classroom) errors.push('Header is missing "Classroom No." (e.g. MC210).');

    // ---- Time columns ----
    const timeCols = [];
    for (let c = dayCol + 1; c <= range.e.c; c++) {
        const tr = parseTimeRange(resolve(headerRow, c).text);
        if (tr) timeCols.push({ col: c, ...tr });
    }
    if (timeCols.length === 0) errors.push('No time slot headers found (e.g. "9:00 – 10:00") next to "DAY / TIME".');

    // ---- Course -> Faculty table ----
    const courses = {};
    let facultyRow = -1;
    for (let r = headerRow + 1; r <= range.e.r; r++) {
        for (let c = range.s.c; c <= range.e.c; c++) {
            if (/^course\s*code/i.test(cellVal(ws, r, c))) { facultyRow = r; break; }
        }
        if (facultyRow >= 0) break;
    }
    if (facultyRow < 0) {
        errors.push('Could not find the "Course Code – Faculty" table below the timetable grid.');
    } else {
        for (let r = facultyRow + 1; r <= range.e.r; r++) {
            for (let c = range.s.c; c <= range.e.c; c++) {
                const t = cellVal(ws, r, c);
                if (!t) continue;
                const m = t.match(/^([A-Z]{2,4}\d{2,4}[A-Z0-9]*)\s*[-–]\s*(.+)$/i);
                if (!m) continue;
                const rest = m[2];
                const sep = [...rest.matchAll(/\s*[-–]\s*/g)].pop();
                if (!sep) { warnings.push(`Course table line "${t}" should look like "CODE - Course Name - Faculty".`); continue; }
                const name = rest.slice(0, sep.index).trim();
                const faculty = rest.slice(sep.index + sep[0].length).trim();
                courses[m[1].toUpperCase()] = { code: m[1].toUpperCase(), name, faculty };
            }
        }
        if (Object.keys(courses).length === 0) errors.push('The "Course Code – Faculty" table has no valid rows.');
    }

    if (errors.length) return { timetable: null, errors, warnings };

    const lookup = (code) => courses[String(code).toUpperCase()];
    const makeClass = (day, span, code, room, batch) => {
        const course = lookup(code);
        if (!course) warnings.push(`${DAY_NAMES[day]} ${toHHmm(span.start)}: course "${code}" is not listed in the Course Code – Faculty table.`);
        return {
            kind: 'CLASS',
            day,
            start: toHHmm(span.start),
            end: toHHmm(span.end),
            course: String(code).toUpperCase(),
            courseName: course ? course.name : '',
            faculty: course ? course.faculty : '',
            room: roomKey(room),
            batch: batch || ''
        };
    };

    // ---- Day rows ----
    const entries = [];
    let dayRows = 0;
    for (let r = headerRow + 1; r < (facultyRow > 0 ? facultyRow : range.e.r + 1); r++) {
        const day = parseDay(resolve(r, dayCol).text);
        if (day === null) continue;
        dayRows++;

        // group consecutive time columns that belong to the same cell / merge
        const spans = [];
        for (const tc of timeCols) {
            const { text, key } = resolve(r, tc.col);
            if (!text) continue;
            const last = spans[spans.length - 1];
            if (last && last.key === key && last.end === tc.start) last.end = tc.end;
            else spans.push({ key, text, start: tc.start, end: tc.end });
        }

        for (const span of spans) {
            const text = span.text;
            if (/^(short|lunch|tea)?\s*break$/i.test(text)) continue;
            const flat = text.split('\n').map((s) => s.trim()).filter(Boolean).join(' ');

            // Elective block: MCA263DX (D2 - MCA210, D3 - MCA213, D4 - MCA005)
            const dx = flat.match(/^([A-Z]{2,4}\d{2,4})DX\b/i);
            if (dx) {
                const pairs = [...flat.matchAll(/\bD(\d+)\s*[-–]\s*([A-Za-z]*\s?\d+)/gi)];
                if (pairs.length === 0) warnings.push(`${DAY_NAMES[day]} ${toHHmm(span.start)}: elective "${flat}" has no "D2 - Room" pairs.`);
                for (const p of pairs) entries.push(makeClass(day, span, `${dx[1]}D${p[1]}`, p[2]));
                continue;
            }

            const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
            const classEntries = [];
            let allClass = true;
            for (const line of lines) {
                let m = line.match(/^([A-Za-z]\d+)\s*[-–]\s*([A-Z]{2,4}\d{2,4}[A-Z0-9]*)\s*[-–]\s*(.+)$/i);
                if (m) { classEntries.push(makeClass(day, span, m[2], m[3], m[1].toUpperCase())); continue; }
                if (COURSE_CODE.test(line)) { classEntries.push(makeClass(day, span, line, classroom)); continue; }
                allClass = false;
            }
            if (allClass) entries.push(...classEntries);
            else if (classEntries.length) {
                warnings.push(`${DAY_NAMES[day]} ${toHHmm(span.start)}: could not fully understand cell "${flat}".`);
                entries.push(...classEntries);
            } else {
                entries.push({ kind: 'EVENT', day, start: toHHmm(span.start), end: toHHmm(span.end), title: flat, course: '', courseName: '', faculty: '', room: '', batch: '' });
            }
        }
    }

    if (dayRows === 0) errors.push('No day rows (Monday … Saturday) found under "DAY / TIME".');
    if (errors.length) return { timetable: null, errors, warnings };

    const label = `MCA Sem ${semNo} Sec ${section}`;
    return {
        timetable: {
            label,
            program: meta.program || 'Master of Computer Applications',
            semesterNo: semNo,
            section,
            classroom,
            effectiveFrom: meta.effectiveFrom || '',
            academicYear: meta.academicYear || '',
            filename,
            courses: Object.values(courses),
            entries
        },
        errors,
        warnings
    };
};

/**
 * Detect faculty and classroom clashes among the regular CLASS entries (lab sessions such as L1/L2/L3 are batch-wise and are ignored) of the CLASS entries
 * of the given timetables ({ label, entries[] }).
 * Identical shared sessions (same course + faculty + room at the same time,
 * e.g. an elective attended by both sections) are NOT clashes.
 */
const detectClashes = (timetables) => {
    const flat = [];
    for (const tt of timetables) {
        for (const e of tt.entries) {
            if (e.kind !== 'CLASS') continue;
            if (/LAB/.test(e.room)) continue; // lab sessions (L1, L2, L3 ...) are batch-wise, not regular classes
            flat.push({ ...e, label: tt.label, s: toMins(e.start), e2: toMins(e.end), fk: facultyKey(e.faculty) });
        }
    }

    const clashes = [];
    const seen = new Set();
    const describe = (x) => ({
        timetable: x.label, course: x.course, courseName: x.courseName, batch: x.batch,
        room: x.room, faculty: x.faculty, start: x.start, end: x.end
    });

    for (let i = 0; i < flat.length; i++) {
        for (let j = i + 1; j < flat.length; j++) {
            const a = flat[i];
            const b = flat[j];
            if (a.day !== b.day) continue;
            const os = Math.max(a.s, b.s);
            const oe = Math.min(a.e2, b.e2);
            if (os >= oe) continue;
            if (a.course === b.course && a.fk === b.fk && a.room === b.room) continue; // shared session

            const what = (x) => `${x.label}: ${x.batch ? `batch ${x.batch} ` : ''}${x.course}${x.courseName ? ` (${x.courseName})` : ''} in ${x.room} at ${x.start}-${x.end}`;
            const where = a.label === b.label ? `both inside ${a.label}` : `${a.label} and ${b.label} overlap`;
            const push = (type, subject) => {
                const key = [type, a.day, subject, os, oe, a.label, a.course, a.batch, b.label, b.course, b.batch].join('|');
                if (seen.has(key)) return;
                seen.add(key);
                const when = `${DAY_NAMES[a.day]} ${fmt12(os)} - ${fmt12(oe)}`;
                const reason = type === 'FACULTY'
                    ? `${subject} is assigned to two classes at the same time on ${when} (${where}). [${what(a)}] vs [${what(b)}]. A faculty member cannot teach in two places at once.`
                    : `${subject} is booked twice on ${when} (${where}). [${what(a)}] vs [${what(b)}]. A classroom cannot hold two classes at once.`;
                clashes.push({
                    type,
                    subject,
                    reason,
                    day: a.day,
                    dayName: DAY_NAMES[a.day],
                    start: toHHmm(os),
                    end: toHHmm(oe),
                    sameTimetable: a.label === b.label,
                    entries: [describe(a), describe(b)]
                });
            };
            if (a.fk && a.fk === b.fk) push('FACULTY', a.faculty);
            if (a.room && a.room === b.room) push('ROOM', a.room);
        }
    }

    clashes.sort((x, y) => x.day - y.day || x.start.localeCompare(y.start) || x.type.localeCompare(y.type));
    return clashes;
};

module.exports = { parseTimetableWorkbook, detectClashes, roomKey, toMins, DAY_NAMES };
