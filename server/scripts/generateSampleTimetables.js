/**
 * Generates the timetable Excel files in the official "Class TimeTable" layout:
 *   - client/public/Timetable_Format_Demo.xlsx   (blank template + instructions)
 *   - sample_timetables/Sem1_SecA.xlsx, Sem1_SecB.xlsx   (1st semester; contain DELIBERATE clashes to demo clash detection)
 *   - sample_timetables/Sem3_SecA.xlsx, Sem3_SecB.xlsx   (3rd semester, transcribed from the supplied timetables)
 *
 * Run:  node server/scripts/generateSampleTimetables.js
 * (needs the devDependency "exceljs")
 */
const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');

const ROOT = path.join(__dirname, '..', '..');
const SAMPLES = path.join(ROOT, 'sample_timetables');
const PUBLIC = path.join(ROOT, 'client', 'public');

const TIME_HEADERS = ['9:00 – 10:00', '10:00 – 11:00', '11:00 – 11:30', '11:30 – 12:30', '12:30 – 1:30', '1:30 – 2:30', '2:30 – 3:30', '3:30 – 4:30'];
// time columns are B..I (col 2..9); D = short break, G = lunch break
const DAY_ROWS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

const thin = { style: 'thin', color: { argb: 'FF000000' } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const center = { vertical: 'middle', horizontal: 'center', wrapText: true };

const LAB3 = (a, b, c) => `${a}\n${b}\n${c}`;
const DX = 'MCA263DX\n(D2 - MCA210,\nD3 - MCA213\nD4 - MCA005)';

const buildSheet = (wb, name, t) => {
    const ws = wb.addWorksheet(name);
    ws.columns = [{ width: 16 }, ...Array(8).fill({ width: 22 })];
    ws.getColumn(4).width = 14;
    ws.getColumn(7).width = 14;

    // ---- header block ----
    const meta = [
        ['Program', t.program],
        ['Semester', t.semester],
        ['Section', t.section],
        ['Classroom No.', t.classroom],
        ['Effective From', t.effectiveFrom],
        ['Academic Year', t.academicYear]
    ];
    meta.forEach(([k, v], i) => {
        const r = i + 1;
        ws.getCell(r, 1).value = k;
        ws.getCell(r, 1).font = { bold: true };
        ws.mergeCells(r, 2, r, 5);
        ws.getCell(r, 2).value = v;
        ws.getCell(r, 2).font = { bold: true, color: { argb: 'FFC00000' } };
        for (let c = 1; c <= 5; c++) ws.getCell(r, c).border = border;
    });

    // ---- grid ----
    const H = 8;
    ws.getCell(H, 1).value = 'DAY / TIME';
    TIME_HEADERS.forEach((h, i) => { ws.getCell(H, i + 2).value = h; });
    for (let c = 1; c <= 9; c++) {
        const cell = ws.getCell(H, c);
        cell.font = { bold: true };
        cell.alignment = center;
        cell.border = border;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } };
    }
    ws.getRow(H).height = 24;

    DAY_ROWS.forEach((d, i) => {
        const r = H + 1 + i;
        ws.getCell(r, 1).value = d;
        ws.getCell(r, 1).font = { bold: true };
        ws.getCell(r, 1).alignment = { vertical: 'middle' };
        for (let c = 1; c <= 9; c++) ws.getCell(r, c).border = border;
        const lines = t.blank ? 2 : Math.max(1, ...t.grid[d].map(([, , txt]) => String(txt).split('\n').length));
        ws.getRow(r).height = 18 * lines + 6;
        t.grid[d].forEach(([from, to, txt]) => {
            const c1 = from.charCodeAt(0) - 64;
            const c2 = to.charCodeAt(0) - 64;
            if (c2 > c1) ws.mergeCells(r, c1, r, c2);
            ws.getCell(r, c1).value = txt;
            ws.getCell(r, c1).alignment = center;
            for (let c = c1; c <= c2; c++) ws.getCell(r, c).border = border;
        });
    });
    // breaks (merged down all six days)
    ws.mergeCells(H + 1, 4, H + 6, 4);
    ws.getCell(H + 1, 4).value = 'Short Break';
    ws.mergeCells(H + 1, 7, H + 6, 7);
    ws.getCell(H + 1, 7).value = 'Lunch Break';
    [4, 7].forEach((c) => { ws.getCell(H + 1, c).alignment = center; });

    // ---- course / faculty table ----
    const F = H + 8;
    ws.mergeCells(F, 1, F, 5);
    ws.mergeCells(F, 6, F, 9);
    ws.getCell(F, 1).value = 'Course Code – Faculty';
    ws.getCell(F, 6).value = 'Course Code – Faculty';
    [1, 6].forEach((c) => { ws.getCell(F, c).font = { bold: true }; });
    const rows = t.blank ? 4 : Math.ceil(t.courses.length / 2);
    for (let i = 0; i < rows; i++) {
        const r = F + 1 + i;
        ws.mergeCells(r, 1, r, 5);
        ws.mergeCells(r, 6, r, 9);
        const left = t.courses[i];
        const right = t.courses[i + rows];
        if (left) ws.getCell(r, 1).value = `${left[0]} - ${left[1]} - ${left[2]}`;
        if (right) ws.getCell(r, 6).value = `${right[0]} - ${right[1]} - ${right[2]}`;
    }
    for (let r = F; r <= F + rows; r++) for (let c = 1; c <= 9; c++) ws.getCell(r, c).border = border;

    if (t.blank) {
        ws.getCell(F + rows + 2, 1).value = 'Course format: CODE - Course Name - Faculty (one course per box). See the Instructions sheet.';
        ws.getCell(F + rows + 2, 1).font = { italic: true, color: { argb: 'FF808080' } };
    }
    ws.views = [{ showGridLines: false }];
    return ws;
};

const instructionsSheet = (wb) => {
    const ws = wb.addWorksheet('Instructions');
    ws.getColumn(1).width = 110;
    const lines = [
        ['HOW TO FILL THIS TIMETABLE', true],
        ['This workbook follows the official "Class TimeTable" layout. Keep the layout and fill in the empty boxes of the "Timetable" sheet. One file = one timetable (one semester + one section).', false],
        ['', false],
        ['1. Header block (rows 1-6): fill Program, Semester (3 or III), Section (A / B), Classroom No. (e.g. MC210), Effective From, Academic Year.', false],
        ['2. Grid: keep "DAY / TIME" and the time headers exactly as they are. Merge cells across slots for 2-hour sessions, just like the printed timetable.', false],
        ['3. Cell formats understood by the system:', false],
        ['      MCA262IA                          -> theory class for the whole section, held in the Classroom No. above', false],
        ['      A1 - MCA261IA - L1               -> lab: batch A1 takes MCA261IA in lab L1 (L1 = LAB1). Put one batch per line.', false],
        ['      MCA263DX (D2 - MCA210, D3 - MCA213, D4 - MCA005)   -> elective: MCA263D2 in MC210, MCA263D3 in MC213, MCA263D4 in MC005', false],
        ['      Anything else (e.g. Director Counselling, Placement Activities) -> treated as an activity; it is shown but not checked for clashes.', false],
        ['4. Course Code – Faculty table (below the grid): one line per course as  CODE - Course Name - Faculty. Every course used in the grid must be listed.', false],
        ['5. Upload timetables together (or one by one) from Bookings > Upload Timetable. The system checks every timetable against the others for:', false],
        ['      - FACULTY clashes (same faculty in two regular classes at the same day and time; lab sessions L1/L2/L3 are ignored)', false],
        ['      - CLASSROOM clashes (same classroom used by two timetables at the same time; lab sessions such as L1, L2, L3 are batch-wise and are ignored)', false],
        ['   An elective attended by both sections (same course, faculty and room at the same time) is a shared session, not a clash.', false],
        ['6. If clashes are found, nothing is saved: the screen lists every clash with the reason. Fix the sheets and upload again (or choose "Upload Anyway").', false],
        ['7. Re-uploading a timetable for the same semester + section replaces the earlier one.', false]
    ];
    lines.forEach(([txt, bold], i) => {
        const c = ws.getCell(i + 1, 1);
        c.value = txt;
        c.font = { bold, size: bold ? 14 : 11 };
        c.alignment = { wrapText: true, vertical: 'top' };
    });
};

const blankTemplate = {
    blank: true,
    program: '', semester: '', section: '', classroom: '', effectiveFrom: '', academicYear: '',
    grid: { MONDAY: [], TUESDAY: [], WEDNESDAY: [], THURSDAY: [], FRIDAY: [], SATURDAY: [] },
    courses: []
};

// ------------------------------------------------------------------ 3rd semester (from the supplied PDF)
const sem3 = (section, classroom, f) => ({
    program: 'Master of Computer Applications',
    semester: 'III',
    section,
    classroom,
    effectiveFrom: '16.09.2026',
    academicYear: '2026-27 ODD SEM',
    grid: {
        MONDAY: [['B', 'C', 'MCA262IA'], ['E', 'F', LAB3('A1 - MCA261IA - L1', 'A2 - MCA262IA - L3', 'A3 - MCA461P - L2')], ['H', 'I', 'Director Counselling']],
        TUESDAY: [['B', 'C', LAB3('A4 - MCA261IA - L1', 'A1 - MCA262IA - L3', 'A2 - MCA461P - L2')], ['E', 'F', 'MCA261IA'], ['H', 'I', 'Minor Project Review']],
        WEDNESDAY: [['B', 'C', DX], ['E', 'F', LAB3('A3 - MCA261IA - L1', 'A4 - MCA262IA - L3', 'A1 - MCA461P - L2')], ['H', 'I', 'Placement Activities / Industry Talk']],
        THURSDAY: [['B', 'B', f.thu9], ['C', 'C', DX], ['E', 'F', 'Project Based Learning'], ['H', 'I', 'Internship Review']],
        FRIDAY: [['C', 'C', f.fri10], ['E', 'F', LAB3('A2 - MCA261IA - L1', 'A3 - MCA262IA - L3', 'A4 - MCA461P - L2')], ['H', 'I', 'Experiential Learning Review']],
        SATURDAY: [['B', 'C', 'Internship / Minor Project Review'], ['E', 'F', 'Placement Activities']]
    },
    courses: f.courses
});

const sem3A = sem3('A', 'MC210', {
    thu9: 'MCA262IA', fri10: 'MCA261IA',
    courses: [
        ['MCA261IA', 'Full Stack Application Development', 'Dr. Savitha R'],
        ['MCA262IA', 'DevOps Automation', 'Dr. Deepika K'],
        ['MCA461P', 'Minor Project', 'Dr. Mohanaradhya'],
        ['MCA462N', 'Internship', 'Prof. Saravanan C'],
        ['MCA263D2', 'Deep Learning', 'Dr. Divya T L'],
        ['MCA263D3', 'Advanced Computer Networks', 'Dr. Usha J'],
        ['MCA263D4', 'Principles UI/UX Design', 'Dr. Jasmine K.S.']
    ]
});
const sem3B = sem3('B', 'MC213', {
    thu9: 'MCA261IA', fri10: 'MCA262IA',
    courses: [
        ['MCA261IA', 'Full Stack Application Development', 'Prof. Prashanth K'],
        ['MCA262IA', 'DevOps Automation', 'Dr. Mohanaradhya'],
        ['MCA461P', 'Minor Project', 'Dr. Mohanaradhya'],
        ['MCA462N', 'Internship', 'Prof. Saravanan C'],
        ['MCA263D2', 'Deep Learning', 'Dr. Divya T L'],
        ['MCA263D3', 'Advanced Computer Networks', 'Dr. Usha J'],
        ['MCA263D4', 'Principles UI/UX Design', 'Dr. Jasmine K.S.']
    ]
});

// ------------------------------------------------------------------ 1st semester (created for this project)
const sat = [['B', 'C', 'Tutorials / Remedial Classes'], ['E', 'F', 'Technical Skill Development']];
const sem1A = {
    program: 'Master of Computer Applications', semester: 'I', section: 'A', classroom: 'MC211',
    effectiveFrom: '16.09.2026', academicYear: '2026-27 ODD SEM',
    grid: {
        MONDAY: [['B', 'B', 'MCA111IA'], ['C', 'C', 'MCA112IA'], ['E', 'F', LAB3('A1 - MCA112IA - L4', 'A2 - MCA113IA - L5', 'A3 - MCA114IA - L8')], ['H', 'H', 'MCA113IA'], ['I', 'I', 'Library / Self Study']],
        TUESDAY: [['B', 'B', 'MCA114IA'], ['C', 'C', 'MCA111IA'], ['E', 'E', 'MCA113IA'], ['F', 'F', 'MCA112IA'], ['H', 'I', 'Mentoring Session']],
        WEDNESDAY: [['B', 'B', 'MCA112IA'], ['C', 'C', 'MCA113IA'], ['E', 'E', 'MCA114IA'], ['F', 'F', 'MCA115N'], ['H', 'I', 'Seminar / Technical Talk']],
        THURSDAY: [['B', 'B', 'MCA111IA'], ['C', 'C', 'MCA114IA'], ['E', 'F', LAB3('A1 - MCA113IA - L5', 'A2 - MCA114IA - L8', 'A3 - MCA112IA - L4')], ['H', 'I', 'Library / Self Study']],
        FRIDAY: [['B', 'B', 'MCA113IA'], ['C', 'C', 'MCA115N'], ['E', 'E', 'MCA112IA'], ['F', 'F', 'MCA111IA'], ['H', 'I', 'Sports / Club Activities']],
        SATURDAY: sat
    },
    courses: [
        ['MCA111IA', 'Mathematical Foundations for Computer Applications', 'Dr. Anitha M'],
        ['MCA112IA', 'Data Structures using C++', 'Dr. Ramesh B'],
        ['MCA113IA', 'Database Management Systems', 'Dr. Savitha R'],
        ['MCA114IA', 'Object Oriented Programming with Java', 'Prof. Sudhir Rao'],
        ['MCA115N', 'Professional Communication and Ethics', 'Prof. Meena Kumari']
    ]
};
const sem1B = {
    program: 'Master of Computer Applications', semester: 'I', section: 'B', classroom: 'MC212',
    effectiveFrom: '16.09.2026', academicYear: '2026-27 ODD SEM',
    grid: {
        MONDAY: [['B', 'B', 'MCA115N'], ['C', 'C', 'MCA111IA'], ['E', 'F', LAB3('A1 - MCA112IA - L4', 'A2 - MCA113IA - L5', 'A3 - MCA114IA - L8')], ['H', 'I', 'Library / Self Study']],
        TUESDAY: [['B', 'B', 'MCA114IA'], ['C', 'C', 'MCA112IA'], ['E', 'E', 'MCA111IA'], ['F', 'F', 'MCA113IA'], ['H', 'I', 'Mentoring Session']],
        WEDNESDAY: [['B', 'B', 'MCA113IA'], ['C', 'C', 'MCA114IA'], ['E', 'E', 'MCA111IA'], ['F', 'F', 'MCA115N'], ['H', 'I', 'Seminar / Technical Talk']],
        THURSDAY: [['B', 'B', 'MCA111IA'], ['C', 'C', 'MCA115N'], ['E', 'E', 'MCA113IA'], ['F', 'F', 'MCA114IA'], ['H', 'I', 'Library / Self Study']],
        FRIDAY: [['B', 'B', 'MCA112IA'], ['C', 'C', 'MCA113IA'], ['E', 'F', LAB3('A1 - MCA113IA - L5', 'A2 - MCA114IA - L8', 'A3 - MCA112IA - L4')], ['H', 'I', 'Sports / Club Activities']],
        SATURDAY: sat
    },
    courses: [
        ['MCA111IA', 'Mathematical Foundations for Computer Applications', 'Dr. Lakshmi N'],
        ['MCA112IA', 'Data Structures using C++', 'Dr. Venkatesh P'],
        ['MCA113IA', 'Database Management Systems', 'Prof. Shruthi G'],
        ['MCA114IA', 'Object Oriented Programming with Java', 'Dr. Harish Kumar'],
        ['MCA115N', 'Professional Communication and Ethics', 'Prof. Meena Kumari']
    ]
};

const write = async (file, sheetName, spec, withInstructions) => {
    const wb = new ExcelJS.Workbook();
    buildSheet(wb, sheetName, spec);
    if (withInstructions) instructionsSheet(wb);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await wb.xlsx.writeFile(file);
    console.log('wrote', path.relative(ROOT, file));
};

(async () => {
    await write(path.join(PUBLIC, 'Timetable_Format_Demo.xlsx'), 'Timetable', blankTemplate, true);
    await write(path.join(SAMPLES, 'Sem1_SecA.xlsx'), 'Timetable', sem1A);
    await write(path.join(SAMPLES, 'Sem1_SecB.xlsx'), 'Timetable', sem1B);
    await write(path.join(SAMPLES, 'MCA_IIIA_MC210_Timetable_2026-27.xlsx'), 'Timetable', sem3A);
    await write(path.join(SAMPLES, 'MCA_IIIB_MC213_Timetable_2026-27.xlsx'), 'Timetable', sem3B);
})();
