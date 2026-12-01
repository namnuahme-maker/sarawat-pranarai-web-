/**
 * SARAWAT PRANARAI - SHARED FRONTEND UTILITIES
 * Canonical Romanization, Roster Sorting, Avatar Fallbacks & Discord Return Bridge.
 */
(function (global) {
  'use strict';

  const GUILD_ID = '1567547042207895664';

  const COMMON_NICKNAMES = {
    'น้ำเหนือ': 'NAMNUAH', 'นำเหนือ': 'NAMNUAH', 'น้ําเหนือ': 'NAMNUAH',
    'นนท์': 'NON', 'นน': 'NON', 'ปัน': 'PUN', 'ปันปัน': 'PUNPUN',
    'คิว': 'Q', 'เบส': 'BEST', 'แบงก์': 'BANK', 'แบงค์': 'BANK',
    'อาร์ม': 'ARM', 'เฟิร์ส': 'FIRST', 'ฟิล์ม': 'FILM', 'กานต์': 'KARN',
    'กาย': 'GUY', 'บีม': 'BEAM', 'มิกซ์': 'MIX', 'แม็กซ์': 'MAX',
    'ไนท์': 'NIGHT', 'ต้นน้ำ': 'TONNAM', 'ไทเกอร์': 'TIGER', 'บอส': 'BOSS',
    'โอม': 'OHM', 'โอ๊ต': 'OAT', 'เจ': 'JAY', 'วิน': 'WIN', 'พีท': 'PEAT',
    'พี': 'P', 'โฟล์ค': 'FOLK', 'เติ้ล': 'TLE', 'ตัง': 'TANG', 'ต้าร์': 'TAR',
    'เนส': 'NES', 'นัท': 'NUT', 'นิว': 'NEW', 'นิค': 'NICK', 'ที': 'T',
    'ท็อป': 'TOP', 'ปอนด์': 'POND', 'ปาล์ม': 'PALM', 'ปลื้ม': 'PLUEM',
    'มาร์ค': 'MARK', 'มายด์': 'MIND', 'มิ้นท์': 'MINT', 'มิว': 'MEW',
    'เมฆ': 'MEK', 'โมเดล': 'MODEL', 'โมจิ': 'MOJI', 'ไอซ์': 'ICE',
    'แอล': 'L', 'เอิร์ธ': 'EARTH', 'เอ้': 'AE', 'เอ็ม': 'M', 'ออม': 'AOM',
    'ออย': 'OIL', 'อัน': 'AUN', 'อุ้ม': 'OUM', 'อู๋': 'AU', 'อิ๊ง': 'INK',
    'อิน': 'IN', 'อิม': 'IM', 'ฮาร์ท': 'HEART', 'ฮิว': 'HUE', 'ซี': 'SEA',
    'ซัน': 'SUN', 'ซูม': 'ZOOM', 'เซฟ': 'SAVE', 'แซม': 'SAM', 'โซ่': 'SO',
    'ซีเกมส์': 'SEAGAMES', 'ดิว': 'DEW', 'ดรีม': 'DREAM', 'ตูน': 'TOON',
    'เต้': 'TAE', 'เตย': 'TOEY', 'ติว': 'TIW', 'โตโต้': 'TOTO', 'ไทม์': 'TIME',
    'นุ๊ก': 'NOOK', 'นนท์ทิว': 'NONTIW', 'น้ำชา': 'NAMCHA', 'น้ำพุ': 'NAMPU',
    'น้ำเพชร': 'NAMPETCH', 'บิ๊ก': 'BIG', 'เบนซ์': 'BENZ', 'บูม': 'BOOM',
    'ปอ': 'POR', 'ปาย': 'PAI', 'ปั๊บ': 'PUP', 'ป๊อป': 'POP', 'เปา': 'PAO',
    'แป้ง': 'PANG', 'โปร': 'PRO', 'ไปร์ท': 'PRIGHT', 'ผิง': 'PING', 'ฝ้าย': 'FAI',
    'พราว': 'PROUD', 'พริม': 'PRIM', 'พลอย': 'PLOY', 'พั้นช์': 'PUNCH',
    'พาร์ท': 'PART', 'พิม': 'PIM', 'พิมมี่': 'PIMMIE', 'พีช': 'PEACH',
    'พุทธ': 'PUT', 'พูห์': 'POOH', 'เพชร': 'PETCH', 'เพลง': 'PLENG', 'แพน': 'PAN',
    'แพร': 'PRAE', 'แพรว': 'PRAEW', 'ฟ้า': 'FAH', 'เฟรม': 'FRAME', 'โฟกัส': 'FOCUS',
    'ภัทร': 'PAT', 'ภีม': 'PEEM', 'ภีมะ': 'PHEEMA', 'ภูมิ': 'PHUM', 'ภู': 'PHU',
    'มังกร': 'MANGKORN', 'มาวิน': 'MAWIN', 'มีน': 'MEAN', 'มุก': 'MOOK',
    'เมย์': 'MAY', 'แมน': 'MAN', 'ไม้': 'MAI', 'ยาหยี': 'YAHEE', 'ยู': 'YOU',
    'ยูโร': 'EURO', 'ริว': 'RYU', 'ลีโอ': 'LEO', 'ลูกน้ำ': 'LOOKNAM',
    'ลูกหมี': 'LOOKMEE', 'ลูกตาล': 'LOOKTAN', 'วาวา': 'WAWA', 'วี': 'V',
    'สตางค์': 'SATANG', 'สมาย': 'SMILE', 'สกาย': 'SKY', 'สนุ๊ก': 'SNOOK',
    'สอง': 'SONG', 'หนิง': 'NING', 'หมู': 'MOO', 'หมิว': 'MIW', 'หยก': 'YOK',
    'หวาน': 'WHAN', 'หมี': 'MEE', 'ออกัส': 'AUGUST', 'ออโต้': 'AUTO',
    'อาโป': 'APO', 'อาร์ตี้': 'ARTY', 'อิง': 'ING', 'อิฐ': 'IT', 'เอเชีย': 'ASIA',
    'โบนัส': 'BONUS', 'ข้าว': 'KHAO', 'ข้าวฟ่าง': 'KHAOFANG', 'ครีม': 'CREAM',
    'คิม': 'KIM', 'จีน': 'JEAN', 'เจได': 'JEDAI', 'เจมส์': 'JAMES',
    'โจ้': 'JOE', 'จ๋า': 'JA', 'ชิน': 'CHIN', 'ซีดี': 'CD', 'ทาม': 'TIME',
    'ทีน่า': 'TINA', 'นโม': 'NAMO', 'นาโน': 'NANO', 'บิว': 'BIEW',
    'บี': 'B', 'บุ๊ค': 'BOOK', 'เบล': 'BELLE', 'แบม': 'BAM',
    'เปรม': 'PREM', 'ฟิวส์': 'FUSE', 'ฟ้าใส': 'FAHSAI', 'มิกกี้': 'MICKEY',
    'มิวสิค': 'MUSIC', 'โม': 'MO', 'รัน': 'RUN', 'ริช': 'RICH',
    'ลิลลี่': 'LILY', 'วุ้น': 'WOON', 'ส้ม': 'SOM', 'สายไหม': 'SAIMAI',
    'ออฟ': 'OFF', 'อันดา': 'ANDA', 'อาย': 'EYE', 'เอฟ': 'F',
    'แชมป์': 'CHAMP', 'โต๋': 'TOR', 'โบ๊ท': 'BOAT', 'โฟร์': 'FOUR',
    'คิมหันต์': 'KIMHAN', 'ต้นกล้า': 'TONKLA', 'ตะวัน': 'TAWAN', 'ทิว': 'TIW',
    'ธาม': 'THAM', 'ธีร์': 'THEE', 'นก': 'NOK', 'นิก': 'NICK',
    'ปิง': 'PING', 'ต้อม': 'TOM', 'บอย': 'BOY', 'เอม': 'AIM',
    'แอม': 'AM', 'อาร์ต': 'ART', 'เชน': 'SHANE', 'มิน': 'MIN',
    'นิวตัน': 'NEWTON', 'ตั๊ก': 'TUK', 'อั้ม': 'AUM', 'ปอร์เช่': 'PORSCHE',
    'ปรีณา': 'PREENA', 'บุญญา': 'BOONYA'
  };

  function romanizeThaiNickname(thai) {
    if (!thai) return 'SARAWAT';
    const clean = String(thai).trim();
    if (!clean || clean === '.' || clean === '-') return 'SARAWAT';
    if (/^[A-Za-z0-9_\-\s]+$/.test(clean)) return clean.toUpperCase();

    if (COMMON_NICKNAMES[clean]) return COMMON_NICKNAMES[clean];

    const withoutTones = clean.replace(/[\u0E48-\u0E4C\u0E47\u0E4D\u0E4E\u0E3A]/g, '');
    if (COMMON_NICKNAMES[withoutTones]) return COMMON_NICKNAMES[withoutTones];

    const withoutGarun = clean.replace(/[ก-ฮ][\u0E30-\u0E39]?\u0E4C/g, '');
    if (COMMON_NICKNAMES[withoutGarun]) return COMMON_NICKNAMES[withoutGarun];

    const cleanWithoutGarunTones = withoutGarun.replace(/[\u0E48-\u0E4C\u0E47\u0E4D\u0E4E\u0E3A]/g, '');
    if (COMMON_NICKNAMES[cleanWithoutGarunTones]) return COMMON_NICKNAMES[cleanWithoutGarunTones];

    let res = clean.replace(/[ก-ฮ][\u0E30-\u0E39]?\u0E4C/g, '').replace(/[\u0E48-\u0E4B]/g, '');
    res = res.replace(/เ([ก-ฮ])ือ([ก-ฮ]?)/g, '$1UAH$2')
      .replace(/เ([ก-ฮ])ีย([ก-ฮ]?)/g, '$1IA$2')
      .replace(/แ([ก-ฮ])ว/g, '$1AEW')
      .replace(/เ([ก-ฮ])ย/g, '$1OEY')
      .replace(/เ([ก-ฮ])า/g, '$1AO')
      .replace(/โ([ก-ฮ])ะ/g, '$1O')
      .replace(/โ([ก-ฮ])([ก-ฮ]?)/g, '$1O$2')
      .replace(/แ([ก-ฮ])([ก-ฮ]?)/g, '$1AE$2')
      .replace(/เ([ก-ฮ])([ก-ฮ]?)/g, '$1E$2')
      .replace(/ไ([ก-ฮ])/g, '$1AI')
      .replace(/ใ([ก-ฮ])/g, '$1AI')
      .replace(/ำ/g, 'AM')
      .replace(/([ก-ฮ])ั([ก-ฮ])/g, '$1U$2');

    const consonants = {
      'ก': 'K', 'ข': 'K', 'ค': 'K', 'ฆ': 'K', 'ง': 'NG',
      'จ': 'J', 'ฉ': 'CH', 'ช': 'CH', 'ซ': 'S', 'ฌ': 'CH',
      'ญ': 'Y', 'ฎ': 'D', 'ฏ': 'T', 'ฐ': 'TH', 'ฑ': 'TH',
      'ฒ': 'TH', 'ณ': 'N', 'ด': 'D', 'ต': 'T', 'ถ': 'TH',
      'ท': 'TH', 'ธ': 'TH', 'น': 'N', 'บ': 'B', 'ป': 'P',
      'ผ': 'PH', 'ฝ': 'F', 'พ': 'PH', 'ฟ': 'F', 'ภ': 'PH',
      'ม': 'M', 'ย': 'Y', 'ร': 'R', 'ล': 'L', 'ว': 'W',
      'ศ': 'S', 'ษ': 'S', 'ส': 'S', 'ห': 'H', 'ฬ': 'L',
      'อ': 'A', 'ฮ': 'H'
    };

    let out = '';
    for (let i = 0; i < res.length; i++) {
      const ch = res[i];
      if (consonants[ch] !== undefined) out += consonants[ch];
      else if (/[A-Z0-9]/i.test(ch)) out += ch.toUpperCase();
    }
    return out.replace(/[^A-Z0-9]/g, '') || 'SARAWAT';
  }

  function getMemberSortKey(member) {
    if (!member) return { isTeacher: false, grade: 99, room: 99, studentNo: 999 };
    const isTeacher = String(member.role || '').toUpperCase() === 'TEACHER' ||
      String(member.shift_role || '').toUpperCase() === 'TEACHER';
    if (isTeacher) return { isTeacher: true, grade: 0, room: 0, studentNo: 0 };

    const rawGc = String(member.grade_class || member.class_room || '').trim();
    const gcMatch = rawGc.match(/(?:ม\.?\s*)?(\d+)\s*[/.-]\s*(\d+)/i);
    const grade = gcMatch ? parseInt(gcMatch[1], 10) : 99;
    const room = gcMatch ? parseInt(gcMatch[2], 10) : 99;

    let studentNo = 999;
    if (member.student_no !== null && member.student_no !== undefined && member.student_no !== '') {
      const parsedNo = parseInt(String(member.student_no).replace(/\D/g, ''), 10);
      if (!isNaN(parsedNo)) studentNo = parsedNo;
    }
    if (studentNo === 999) {
      const noMatch = rawGc.match(/\((\d+)\)/);
      if (noMatch) studentNo = parseInt(noMatch[1], 10);
    }
    return { isTeacher: false, grade, room, studentNo };
  }

  function sortMembersByGradeRoomNumber(members) {
    if (!Array.isArray(members)) return [];
    return [...members].sort((a, b) => {
      const keyA = getMemberSortKey(a);
      const keyB = getMemberSortKey(b);
      if (keyA.isTeacher !== keyB.isTeacher) return keyA.isTeacher ? -1 : 1;
      if (keyA.grade !== keyB.grade) return keyA.grade - keyB.grade;
      if (keyA.room !== keyB.room) return keyA.room - keyB.room;
      if (keyA.studentNo !== keyB.studentNo) return keyA.studentNo - keyB.studentNo;
      return String(a.duty_id || '').localeCompare(String(b.duty_id || ''));
    });
  }

  function getOfficerPhotoFallback(labelOrName, dutyId) {
    const raw = String(labelOrName || dutyId || 'S').trim();
    const cleaned = raw.replace(/^(นาย|นางสาว|นาง|เด็กชาย|เด็กหญิง)\s*/i, '').trim();
    const initial = (cleaned.charAt(0) || 'S').toUpperCase();
    return `https://ui-avatars.com/api/?name=${encodeURIComponent(initial)}&background=0f172a&color=38bdf8&bold=true&size=128&format=svg`;
  }

  function buildDiscordLinks(channelId) {
    const pathPart = channelId ? `${GUILD_ID}/${channelId}` : '@me';
    return {
      deepLink: `discord://discord.com/channels/${pathPart}`,
      webLink: `https://discord.com/channels/${pathPart}`
    };
  }

  function returnToDiscord(channelId, opts = {}) {
    const { tryClose = true, fallbackDelayMs = 1500, webFallback = true } = opts;
    const { deepLink, webLink } = buildDiscordLinks(channelId);
    if (tryClose) {
      try { window.close(); } catch (_) {}
    }
    try { window.location.href = deepLink; } catch (_) {}
    if (webFallback) {
      setTimeout(() => {
        if (document.visibilityState !== 'hidden') {
          try { window.location.href = webLink; } catch (_) {}
        }
      }, fallbackDelayMs);
    }
    return { deepLink, webLink };
  }

  global.SarawatUtils = {
    GUILD_ID,
    COMMON_NICKNAMES,
    romanizeThaiNickname,
    getMemberSortKey,
    sortMembersByGradeRoomNumber,
    getOfficerPhotoFallback,
    buildDiscordLinks,
    returnToDiscord
  };

  if (!global.COMMON_NICKNAMES) global.COMMON_NICKNAMES = COMMON_NICKNAMES;
  if (!global.romanizeThaiNickname) global.romanizeThaiNickname = romanizeThaiNickname;
  if (!global.getMemberSortKey) global.getMemberSortKey = getMemberSortKey;
  if (!global.sortMembersByGradeRoomNumber) global.sortMembersByGradeRoomNumber = sortMembersByGradeRoomNumber;
  if (!global.getOfficerPhotoFallback) global.getOfficerPhotoFallback = getOfficerPhotoFallback;
  if (!global.returnToDiscord) global.returnToDiscord = returnToDiscord;
})(window);
