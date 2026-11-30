import './TimetableGrid.css';

// Same layout as the Excel / printed "Class TimeTable" sheet
const HEADERS = ['9:00 – 10:00', '10:00 – 11:00', '11:00 – 11:30', '11:30 – 12:30', '12:30 – 1:30', '1:30 – 2:30', '2:30 – 3:30', '3:30 – 4:30'];
// teaching slots in minutes since midnight, split by the two breaks
const SEGMENTS = [
    [{ s: 540, e: 600 }, { s: 600, e: 660 }],
    [{ s: 690, e: 750 }, { s: 750, e: 810 }],
    [{ s: 870, e: 930 }, { s: 930, e: 990 }]
];
const DAYS = [
    { no: 1, name: 'MONDAY' }, { no: 2, name: 'TUESDAY' }, { no: 3, name: 'WEDNESDAY' },
    { no: 4, name: 'THURSDAY' }, { no: 5, name: 'FRIDAY' }, { no: 6, name: 'SATURDAY' }
];
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];

const toMins = (hhmm) => {
    const [h, m] = String(hhmm).split(':');
    return parseInt(h, 10) * 60 + parseInt(m, 10);
};
const labShort = (room) => String(room).replace(/^LAB(\d+)$/, 'L$1');
const roomLong = (room) => String(room).replace(/^MC(\d+)$/, 'MCA$1');

// Turn the entries of one cell into the text lines shown in the sheet
const cellLines = (entries) => {
    const lines = [];
    const electives = entries.filter(e => e.kind === 'CLASS' && !e.batch && /^[A-Z]{2,4}\d{2,4}D\d$/.test(e.course));
    entries.forEach(e => {
        if (e.kind === 'EVENT') lines.push(e.title);
        else if (e.batch) lines.push(`${e.batch} - ${e.course} - ${labShort(e.room)}`);
        else if (!electives.includes(e)) lines.push(e.course);
    });
    if (electives.length) {
        const prefix = electives[0].course.replace(/D\d$/, '');
        lines.push(`${prefix}DX`);
        lines.push(`(${electives.map(e => `D${e.course.slice(-1)} - ${roomLong(e.room)}`).join(', ')})`);
    }
    return lines;
};

const buildRows = (entries) => DAYS.map(({ no, name }) => {
    // group the day's entries into cells by identical time range
    const groups = new Map();
    entries.filter(e => e.day === no).forEach(e => {
        const key = `${e.start}-${e.end}`;
        if (!groups.has(key)) groups.set(key, { s: toMins(e.start), e: toMins(e.end), entries: [] });
        groups.get(key).entries.push(e);
    });
    const cells = [...groups.values()].sort((a, b) => a.s - b.s);

    const segs = SEGMENTS.map((slots) => {
        const out = [];
        let i = 0;
        while (i < slots.length) {
            const cell = cells.find(c => c.s < slots[i].e && c.e > slots[i].s);
            if (!cell) { out.push({ span: 1, lines: [] }); i += 1; continue; }
            let span = 0;
            while (i + span < slots.length && cell.s < slots[i + span].e && cell.e > slots[i + span].s) span += 1;
            out.push({ span, lines: cellLines(cell.entries) });
            i += span;
        }
        return out;
    });
    return { name, segs };
});

const TimetableGrid = ({ layout }) => {
    const rows = buildRows(layout.entries || []);
    const courses = layout.courses || [];
    const half = Math.ceil(courses.length / 2);
    const left = courses.slice(0, half);
    const right = courses.slice(half);
    const tableRows = Math.max(left.length, right.length, 1);
    const cls = `${ROMAN[layout.semesterNo] || layout.semesterNo}${layout.section}`;

    const Cell = ({ c }) => (
        <td colSpan={c.span} className="tt-cell">
            {c.lines.map((l, i) => <div key={i}>{l}</div>)}
        </td>
    );

    return (
        <div className="tt-wrap">
            <div className="tt-sheet">
                {/* Header block */}
                <table className="tt-table tt-head">
                    <tbody>
                        <tr>
                            <td className="tt-title" rowSpan={1}>Class TimeTable</td>
                            <td className="tt-pg">PG</td>
                            <td className="tt-red tt-bold">MCA</td>
                            <td className="tt-red tt-bold">{cls}</td>
                            <td className="tt-room" colSpan={2}>
                                <div className="tt-red tt-roomno">{layout.classroom}</div>
                                <div className="tt-roomlbl">Classroom No.</div>
                            </td>
                        </tr>
                        <tr>
                            <td className="tt-program">Program</td>
                            <td className="tt-red tt-bold tt-programname" colSpan={3}>{layout.program || 'Master of Computer Applications'}</td>
                            <td className="tt-wef">w.e.f<br />{layout.academicYear}</td>
                            <td className="tt-wef">{layout.effectiveFrom}<br />&nbsp;</td>
                        </tr>
                    </tbody>
                </table>

                {/* Timetable grid */}
                <table className="tt-table tt-grid">
                    <colgroup>
                        <col style={{ width: '13%' }} /><col /><col /><col style={{ width: '8%' }} /><col /><col /><col style={{ width: '8%' }} /><col /><col />
                    </colgroup>
                    <thead>
                        <tr>
                            <th className="tt-daycol">DAY / TIME</th>
                            {HEADERS.map(h => <th key={h}>{h}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((r, idx) => (
                            <tr key={r.name}>
                                <td className="tt-day">{r.name}</td>
                                {r.segs[0].map((c, i) => <Cell key={`a${i}`} c={c} />)}
                                {idx === 0 && <td rowSpan={6} className="tt-break">Short<br />Break</td>}
                                {r.segs[1].map((c, i) => <Cell key={`b${i}`} c={c} />)}
                                {idx === 0 && <td rowSpan={6} className="tt-break">Lunch<br />Break</td>}
                                {r.segs[2].map((c, i) => <Cell key={`c${i}`} c={c} />)}
                            </tr>
                        ))}
                    </tbody>
                </table>

                {/* Course - Faculty */}
                <table className="tt-table tt-courses">
                    <thead>
                        <tr><th>Course Code – Faculty</th><th>Course Code – Faculty</th></tr>
                    </thead>
                    <tbody>
                        {Array.from({ length: tableRows }).map((_, i) => (
                            <tr key={i}>
                                <td>{left[i] ? `${left[i].code} - ${left[i].name} - ${left[i].faculty}` : ' '}</td>
                                <td>{right[i] ? `${right[i].code} - ${right[i].name} - ${right[i].faculty}` : ' '}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>

                <div className="tt-sign">
                    <span>Dept. TTO</span><span>Dept. Head</span><span>Chief-TTO</span><span>Dean Academics</span>
                </div>
            </div>
        </div>
    );
};

export default TimetableGrid;
