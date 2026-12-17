import type { MafiaLanguage, MafiaRole } from '../src/shared/types.ts';

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatPlayerMention(p: {
  telegramId: number;
  displayName: string;
  username?: string;
}): string {
  const safeName = escapeHtml(p.displayName || p.username || `Игрок ${p.telegramId}`);
  return `<a href="tg://user?id=${p.telegramId}">${safeName}</a>`;
}

export function formatDurationMmSs(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getRoleLabel(role: MafiaRole, lang: MafiaLanguage): string {
  if (lang === 'uz') {
    switch (role) {
      case 'don':
        return '👑 Don (Mafiya boshlig‘i)';
      case 'mafia':
        return '🔫 Mafiya';
      case 'commissioner':
        return '🕵️ Komissar';
      case 'doctor':
        return '🩺 Shifokor';
      case 'civilian':
        return '👤 Tinch aholi';
    }
  }
  switch (role) {
    case 'don':
      return '👑 Дон (Глава мафии)';
    case 'mafia':
      return '🔫 Мафия';
    case 'commissioner':
      return '🕵️ Комиссар';
    case 'doctor':
      return '🩺 Врач';
    case 'civilian':
      return '👤 Мирный житель';
  }
}

export function getRoleBriefDescription(
  role: MafiaRole,
  lang: MafiaLanguage,
): string {
  if (lang === 'uz') {
    switch (role) {
      case 'don':
        return 'Siz Mafiya jamoasining yetakchisisiz. Har tun jamoangiz bilan nishonni tanlaysiz. Ovozlar tenglashsa, sizning tanlovingiz hal qiluvchi bo‘ladi.';
      case 'mafia':
        return 'Siz Mafiya a’zosisiz. Har tun jamoangiz bilan bir o‘yinchini yo‘q qilish uchun ovoz berasiz va kunduzi shubha uyg‘otmaslikka harakat qilasiz.';
      case 'commissioner':
        return 'Siz Komissarsiz. Har tun bir o‘yinchini tekshirib, u Mafiya jamoasiga tegishli yoki yo‘qligini bilib olasiz.';
      case 'doctor':
        return 'Siz Shifokorsiz. Har tun bir o‘yinchini (o‘zingizni ham) himoya qilib, Mafiya hujumidan qutqarib qolishingiz mumkin.';
      case 'civilian':
        return 'Siz Tinch aholi vakilisiz. Kunduzgi muhokama va ovoz berishda Mafiyani fosh etib, shaharni qutqaring!';
    }
  }
  switch (role) {
    case 'don':
      return 'Вы лидер Мафии. Каждую ночь вы вместе с командой выбираете цель; при равенстве голосов мафии решающее слово за вами.';
    case 'mafia':
      return 'Вы член Мафии. Каждую ночь голосуйте за цель вместе с командой и убеждайте город днём, что вы мирный житель.';
    case 'commissioner':
      return 'Вы Комиссар. Каждую ночь вы проверяете одного игрока и узнаёте, относится ли он к Мафии.';
    case 'doctor':
      return 'Вы Врач. Каждую ночь вы выбираете одного игрока (включая себя), чтобы спасти его от покушения Мафии.';
    case 'civilian':
      return 'Вы Мирный житель. Внимательно следите за обсуждением днём и голосуйте, чтобы вычислить всех членов Мафии!';
  }
}

export const MAFIA_TEXT = {
  ru: {
    brandHeader: '🟣 <b>PLAYX GAME · КЛАССИЧЕСКАЯ МАФИЯ</b>',
    groupOnly:
      '🎩 Классическая «Мафия» проводится в <b>групповых чатах Telegram</b>.\n\nДобавьте этого бота в группу (с правами на отправку сообщений) и введите команду <code>/mafia</code>.\n\nОбязательно нажмите /start в личном чате с ботом, чтобы получать свою секретную роль!',
    privateWelcome:
      '🟣 <b>PLAYX GAME · Классическая Мафия</b>\n\nБот готов отправлять вам секретные роли и принимать ночные действия в личных сообщениях.\n\nЧтобы начать партию, перейдите в групповой чат и отправьте <code>/mafia</code>.',
    activeGameExists:
      '⚠️ В этом чате уже идёт игра или регистрация в «Мафию». Используйте <code>/mafiastatus</code> или <code>/stopmafia</code>.',
    lobbyTitle: '🎭 <b>НАБОР ИГРОКОВ В МАФИЮ</b>',
    lobbySubtitle:
      'Тёмный город засыпает... Присоединяйтесь к столу. Минимум 6 игроков, максимум 20.',
    lobbyHost: 'Ведущий стола',
    lobbyPlayersCount: (n: number, max: number) =>
      `Игроков за столом: <b>${n} / ${max}</b>`,
    lobbyNoPlayers: '<i>Пока никто не присоединился. Нажмите кнопку ниже!</i>',
    lobbyHintPm:
      '📩 <i>Важно: каждый участник должен хотя бы один раз нажать «Start» в личке с ботом, чтобы получить секретную роль.</i>',
    btnJoin: '🎭 Присоединиться',
    btnLeave: '🚪 Выйти',
    btnStart: '▶️ Начать игру',
    btnCancel: '✖️ Отменить',
    btnPlayAgain: '🔄 Играть снова',
    btnOpenBot: '🤖 Открыть бота (ЛС)',
    btnLangSwitch: '🌐 Язык: RU / O‘Z',
    btnSkipDiscussion: '🗳 Начать голосование сейчас',
    joinedAlert: 'Вы присоединились к игре! Не забудьте открыть бота в ЛС.',
    joinedNeedPmAlert:
      'Вы в списке! Обязательно откройте бота в ЛС и нажмите Start для получения роли.',
    alreadyJoinedAlert: 'Вы уже участвуете в этом лобби.',
    lobbyFullAlert: 'Лобби заполнено (максимум 20 игроков).',
    leftAlert: 'Вы покинули лобби.',
    notInLobbyAlert: 'Вас нет в списке участников.',
    hostOnlyAlert: 'Только ведущий стола или администратор группы может выполнить это действие.',
    needMinPlayersAlert: (min: number, cur: number) =>
      `Для старта нужно минимум ${min} игроков (сейчас: ${cur}).`,
    registrationCancelled: '🚫 Регистрация в игру «Мафия» отменена.',
    gameStopped: '🛑 Текущая игра «Мафия» остановлена досрочно.',
    noActiveGame: 'ℹ️ В этой группе сейчас нет активной игры «Мафия». Введите <code>/mafia</code>, чтобы начать новую.',
    rolesAssignedGroup:
      '🃏 <b>РОЛИ РАСПРЕДЕЛЕНЫ!</b>\nБот отправил каждому игроку его секретную роль в личные сообщения.',
    missingPmWarning: (mentions: string) =>
      `⚠️ Следующие игроки ещё не запустили бота в ЛС: ${mentions}\nНажмите кнопку ниже и отправьте <b>Start</b>, чтобы немедленно получить свою роль:`,
    btnGetRoleInPm: '📩 Получить роль в ЛС',
    pmRoleHeader: '🟣 <b>PLAYX GAME · ВАША СЕКРЕТНАЯ РОЛЬ</b>',
    pmMafiaTeammates: (list: string) =>
      `\n🤝 <b>Ваша команда Мафии:</b>\n${list}`,
    pmRoleDeliveredToChat:
      '✅ Ваша секретная роль успешно отправлена! Возвращайтесь в групповой чат.',
    pmRoleNotFound:
      'ℹ️ Активная игра с вашим участием не найдена или вы уже получили роль.',
    nightTitle: (round: number, sec: number) =>
      `🌙 <b>НОЧЬ ${round}</b> · Город засыпает\n\nМафия выходит на охоту, Комиссар ведёт расследование, а Врач готовится спасать жизни.\n⏳ У активных ролей есть <b>${sec} сек.</b> на выбор в личных сообщениях.`,
    livingPlayersHeader: (count: number) =>
      `👥 <b>Живые игроки (${count}):</b>`,
    nightPmKillTitle: (round: number) =>
      `🌙 <b>НОЧЬ ${round} · ВЫБОР МАФИИ</b>\nВыберите игрока, которого команда мафии попытается устранить этой ночью:`,
    nightPmCommTitle: (round: number) =>
      `🌙 <b>НОЧЬ ${round} · ПРОВЕРКА КОМИССАРА</b>\nВыберите игрока для ночной проверки:`,
    nightPmDocTitle: (round: number) =>
      `🌙 <b>НОЧЬ ${round} · ЗАЩИТА ВРАЧА</b>\nВыберите игрока (или себя), кого вы защитите этой ночью:`,
    nightActionAccepted: '✅ Ваш ночной выбор принят и зафиксирован.',
    nightActionDuplicate: 'Вы уже сделали выбор в эту ночь.',
    nightActionNotEligible: 'Вы не можете выполнить это ночное действие.',
    nightMafiaTeamUpdate: (actorName: string, targetName: string) =>
      `🤝 <i>${escapeHtml(actorName)}</i> выбрал цель: <b>${escapeHtml(targetName)}</b>`,
    commResultMafia: (name: string) =>
      `🕵️ <b>Результат проверки:</b> ${escapeHtml(name)} — <b>МАФИЯ!</b>`,
    commResultClean: (name: string) =>
      `🕵️ <b>Результат проверки:</b> ${escapeHtml(name)} — <b>Мирный житель</b> (не мафия).`,
    morningHeader: (round: number) => `☀️ <b>ДЕНЬ ${round} · ГОРОД ПРОСЫПАЕТСЯ</b>`,
    morningKilled: (mention: string) =>
      `💀 Этой ночью мафия устранила игрока ${mention}.`,
    morningSaved:
      '🛡 <b>Врач спас игрока!</b> Этой ночью никто не погиб.',
    morningQuiet:
      '🕊 Ночь прошла тихо. Никто не пострадал.',
    discussionText: (sec: number) =>
      `💬 У выживших есть <b>${sec} сек.</b> на обсуждение в чате. После этого начнётся открытое голосование.`,
    votingTitle: (round: number, sec: number) =>
      `🗳 <b>ГОЛОСОВАНИЕ · РАУНД ${round}</b>\nВыберите игрока, которого нужно изгнать из города (1 голос с игрока, <b>${sec} сек.</b>):`,
    revoteTitle: (round: number, sec: number) =>
      `⚖️ <b>ПЕРЕГОЛОСОВАНИЕ · РАУНД ${round}</b>\nГолоса разделились поровну! Выберите одного из кандидатов (<b>${sec} сек.</b>):`,
    voteProgress: (voted: number, total: number) =>
      `Проголосовало: <b>${voted} / ${total}</b>`,
    voteCountedAlert: (name: string) => `✅ Ваш голос за ${name} учтён.`,
    voteDuplicateAlert: 'Вы уже проголосовали в этом раунде.',
    voteDeadAlert: '💀 Вы выбыли из игры и не можете голосовать.',
    voteInvalidAlert: 'Сейчас нельзя проголосовать за этого игрока.',
    voteResultHeader: (round: number) =>
      `📊 <b>ИТОГИ ГОЛОСОВАНИЯ (раунд ${round}):</b>`,
    voteNoVotes: '🤐 Никто не проголосовал — город не вынес приговор.',
    voteEliminated: (mention: string, votes: number) =>
      `⚖️ По итогам голосования город покидает ${mention} (голосов: <b>${votes}</b>).`,
    voteTiedStartRevote:
      '⚖️ <b>Ничья по голосам!</b> Объявляется переголосование между лидерами.',
    voteTiedDeadlock:
      '⚖️ <b>Ничья при переголосовании!</b> Город не смог принять решение — никто не изгнан.',
    endGameTitle: '🏁 <b>ИГРА ОКОНЧЕНА</b>',
    civiliansWin: '🏙 <b>ПОБЕДА МИРНЫХ ЖИТЕЛЕЙ!</b>\nВсе члены Мафии разоблачены и изгнаны из города.',
    mafiaWin: '🎩 <b>ПОБЕДА МАФИИ!</b>\nМафия сравнялась по численности с остальными игроками и захватила город.',
    endGameRolesHeader: '🎭 <b>РОЛИ ИГРОКОВ:</b>',
    endGameMeta: (rounds: number, duration: string) =>
      `🗳 Раундов голосования: <b>${rounds}</b>\n⏱ Длительность игры: <b>${duration}</b>`,
    endGameStatsHeader: '🏆 <b>СТАТИСТИКА ИГРОКОВ (PLAYX GAME):</b>',
    statusHeader: '📌 <b>СТАТУС ИГРЫ «МАФИЯ»</b>',
    helpText: [
      '🟣 <b>PLAYX GAME · ПРАВИЛА И КОМАНДЫ «МАФИИ»</b>',
      '',
      '<b>Команды в группе:</b>',
      '• <code>/mafia</code> — открыть набор игроков (6–20 чел.)',
      '• <code>/mafiastatus</code> — текущий статус, фаза и список живых',
      '• <code>/mafiahelp</code> — правила и команды игры',
      '• <code>/stopmafia</code> — остановить текущую игру (ведущий/админ)',
      '',
      '<b>Классические роли:</b>',
      '• 👑 <b>Дон</b> — глава мафии; участвует в ночном выборе цели и решает при ничьей',
      '• 🔫 <b>Мафия</b> — команда, выбирающая жертву каждой ночью',
      '• 🕵️ <b>Комиссар</b> — каждую ночь проверяет одного игрока на принадлежность к мафии',
      '• 🩺 <b>Врач</b> — каждую ночь защищает одного игрока (включая себя)',
      '• 👤 <b>Мирный житель</b> — ищет мафию днём и голосует на совете',
      '',
      '<b>Условия победы:</b>',
      '• Мирные побеждают, когда выбывает вся Мафия.',
      '• Мафия побеждает, когда сравнивается по числу с оставшимися мирными игроками.',
    ].join('\n'),
  },
  uz: {
    brandHeader: '🟣 <b>PLAYX GAME · KLASSIK MAFIYA</b>',
    groupOnly:
      '🎩 Klassik «Mafiya» o‘yini <b>Telegram guruh chatlarida</b> o‘ynaladi.\n\nBotni guruhga qo‘shing va <code>/mafia</code> buyrug‘ini yuboring.\n\nMaxfiy rolingizni olish uchun bot bilan shaxsiy chatda /start tugmasini bosing!',
    privateWelcome:
      '🟣 <b>PLAYX GAME · Klassik Mafiya</b>\n\nBot sizga shaxsiy xabar orqali maxfiy rol va tungi harakatlarni yuborishga tayyor.\n\nO‘yinni boshlash uchun guruh chatida <code>/mafia</code> buyrug‘ini yuboring.',
    activeGameExists:
      '⚠️ Bu guruhda allaqachon «Mafiya» o‘yini yoki ro‘yxatga olish ketmoqda. <code>/mafiastatus</code> yoki <code>/stopmafia</code> dan foydalaning.',
    lobbyTitle: '🎭 <b>MAFIYA O‘YINIGA QABUL</b>',
    lobbySubtitle:
      'Qorong‘i shahar uyquga ketmoqda... O‘yinga qo‘shiling! Kamida 6, ko‘pi bilan 20 o‘yinchi.',
    lobbyHost: 'O‘yin boshlovchisi',
    lobbyPlayersCount: (n: number, max: number) =>
      `Ro‘yxatdan o‘tganlar: <b>${n} / ${max}</b>`,
    lobbyNoPlayers: '<i>Hozircha hech kim qo‘shilmadi. Quyidagi tugmani bosing!</i>',
    lobbyHintPm:
      '📩 <i>Muhim: har bir ishtirokchi maxfiy rolini olishi uchun botga shaxsiy chatda Start bosgan bo‘lishi kerak.</i>',
    btnJoin: '🎭 Qo‘shilish',
    btnLeave: '🚪 Chiqish',
    btnStart: '▶️ O‘yinni boshlash',
    btnCancel: '✖️ Bekor qilish',
    btnPlayAgain: '🔄 Yana o‘ynash',
    btnOpenBot: '🤖 Botni ochish (Shaxsiy)',
    btnLangSwitch: '🌐 Til: O‘Z / RU',
    btnSkipDiscussion: '🗳 Ovoz berishni boshlash',
    joinedAlert: 'Siz o‘yinga qo‘shildingiz! Botni shaxsiy chatda ochishni unutmang.',
    joinedNeedPmAlert:
      'Siz ro‘yxatdasiz! Rolni olish uchun botga shaxsiy chatda Start bosing.',
    alreadyJoinedAlert: 'Siz allaqachon bu o‘yinga qo‘shilgansiz.',
    lobbyFullAlert: 'O‘yin to‘lgan (maksimal 20 o‘yinchi).',
    leftAlert: 'Siz ro‘yxatdan chiqdingiz.',
    notInLobbyAlert: 'Siz o‘yinchilar ro‘yxatida emassiz.',
    hostOnlyAlert: 'Bu amalni faqat boshlovchi yoki guruh administratori bajara oladi.',
    needMinPlayersAlert: (min: number, cur: number) =>
      `O‘yinni boshlash uchun kamida ${min} o‘yinchi kerak (hozir: ${cur}).`,
    registrationCancelled: '🚫 «Mafiya» o‘yiniga ro‘yxatga olish bekor qilindi.',
    gameStopped: '🛑 Joriy «Mafiya» o‘yini to‘xtatildi.',
    noActiveGame: 'ℹ️ Bu guruhda faol «Mafiya» o‘yini yo‘q. Yangi o‘yin uchun <code>/mafia</code> yuboring.',
    rolesAssignedGroup:
      '🃏 <b>ROLLAR TAQSIMLANDI!</b>\nBot har bir o‘yinchiga maxfiy rolini shaxsiy xabar orqali yubordi.',
    missingPmWarning: (mentions: string) =>
      `⚠️ Quyidagi o‘yinchilar hali botni shaxsiy chatda ishga tushirmagan: ${mentions}\nRolingizni olish uchun quyidagi tugmani bosib <b>Start</b> yuboring:`,
    btnGetRoleInPm: '📩 Rolni shaxsiy chatda olish',
    pmRoleHeader: '🟣 <b>PLAYX GAME · SIZNING MAXFIY ROLINGIZ</b>',
    pmMafiaTeammates: (list: string) =>
      `\n🤝 <b>Sizning Mafiya jamoangiz:</b>\n${list}`,
    pmRoleDeliveredToChat:
      '✅ Maxfiy rolingiz yuborildi! Guruh chatiga qaytishingiz mumkin.',
    pmRoleNotFound:
      'ℹ️ Siz qatnashayotgan faol o‘yin topilmadi yoki rol allaqachon yuborilgan.',
    nightTitle: (round: number, sec: number) =>
      `🌙 <b>${round}-TUN</b> · Shahar uyquga ketadi\n\nMafiya ovga chiqadi, Komissar tekshiruv o‘tkazadi, Shifokor esa bemorni himoya qiladi.\n⏳ Maxsus rollar shaxsiy chatda <b>${sec} soniya</b> ichida tanlov qiladi.`,
    livingPlayersHeader: (count: number) =>
      `👥 <b>Tirik o‘yinchilar (${count}):</b>`,
    nightPmKillTitle: (round: number) =>
      `🌙 <b>${round}-TUN · MAFIYA TANLOVI</b>\nBu tunda jamoangiz yo‘q qilmoqchi bo‘lgan o‘yinchini tanlang:`,
    nightPmCommTitle: (round: number) =>
      `🌙 <b>${round}-TUN · KOMISSAR TEKSHIRUVI</b>\nTekshirish uchun bir o‘yinchini tanlang:`,
    nightPmDocTitle: (round: number) =>
      `🌙 <b>${round}-TUN · SHIFOKOR HIMOYASI</b>\nBu tunda himoya qilinadigan o‘yinchini (yoki o‘zingizni) tanlang:`,
    nightActionAccepted: '✅ Tungi tanlovingiz qabul qilindi.',
    nightActionDuplicate: 'Siz bu tunda allaqachon tanlov qilgansiz.',
    nightActionNotEligible: 'Siz bu tungi harakatni bajara olmaysiz.',
    nightMafiaTeamUpdate: (actorName: string, targetName: string) =>
      `🤝 <i>${escapeHtml(actorName)}</i> nishon tanladi: <b>${escapeHtml(targetName)}</b>`,
    commResultMafia: (name: string) =>
      `🕵️ <b>Tekshiruv natijasi:</b> ${escapeHtml(name)} — <b>MAFIYA!</b>`,
    commResultClean: (name: string) =>
      `🕵️ <b>Tekshiruv natijasi:</b> ${escapeHtml(name)} — <b>Tinch aholi</b> (mafiya emas).`,
    morningHeader: (round: number) => `☀️ <b>${round}-KUN · SHAHAR UYG‘ONMOQDA</b>`,
    morningKilled: (mention: string) =>
      `💀 Bu tunda mafiya ${mention} ni o‘yindan chiqardi.`,
    morningSaved:
      '🛡 <b>Shifokor o‘yinchini qutqardi!</b> Bu tunda hech kim halok bo‘lmadi.',
    morningQuiet:
      '🕊 Tun tinch o‘tdi. Hech kim jabrlanmadi.',
    discussionText: (sec: number) =>
      `💬 Tirik o‘yinchilarga muhokama uchun <b>${sec} soniya</b> beriladi. So‘ng ochiq ovoz berish boshlanadi.`,
    votingTitle: (round: number, sec: number) =>
      `🗳 <b>OVOZ BERISH · ${round}-RAUND</b>\nShahardan chiqariladigan o‘yinchini tanlang (har bir tirik o‘yinchidan 1 ovoz, <b>${sec} soniya</b>):`,
    revoteTitle: (round: number, sec: number) =>
      `⚖️ <b>QAYTA OVOZ BERISH · ${round}-RAUND</b>\nOvozlar teng bo‘lib qoldi! Nomzodlardan birini tanlang (<b>${sec} soniya</b>):`,
    voteProgress: (voted: number, total: number) =>
      `Ovoz berdi: <b>${voted} / ${total}</b>`,
    voteCountedAlert: (name: string) => `✅ ${name} uchun ovozingiz qabul qilindi.`,
    voteDuplicateAlert: 'Siz bu raundda allaqachon ovoz bergansiz.',
    voteDeadAlert: '💀 Siz o‘yindan chiqqansiz va ovoz bera olmaysiz.',
    voteInvalidAlert: 'Hozir bu o‘yinchiga ovoz berib bo‘lmaydi.',
    voteResultHeader: (round: number) =>
      `📊 <b>OVOZ BERISH NATIJALARI (${round}-raund):</b>`,
    voteNoVotes: '🤐 Hech kim ovoz bermadi — hech kim chiqarilmadi.',
    voteEliminated: (mention: string, votes: number) =>
      `⚖️ Ovoz berish natijasiga ko‘ra ${mention} o‘yinni tark etadi (ovozlar: <b>${votes}</b>).`,
    voteTiedStartRevote:
      '⚖️ <b>Ovozlar tenglashdi!</b> Yetakchilar o‘rtasida qayta ovoz berish boshlanadi.',
    voteTiedDeadlock:
      '⚖️ <b>Qayta ovoz berishda ham durang!</b> Bu kunda hech kim chiqarilmadi.',
    endGameTitle: '🏁 <b>O‘YIN YAKUNLANDI</b>',
    civiliansWin: '🏙 <b>TINCH AHOLI G‘ALABASI!</b>\nBarcha Mafiya a’zolari fosh etildi va shahardan chiqarildi.',
    mafiaWin: '🎩 <b>MAFIYA G‘ALABASI!</b>\nMafiya soni qolgan o‘yinchilar soniga tenglashdi va shaharni egalladi.',
    endGameRolesHeader: '🎭 <b>O‘YINCHILAR ROLLARI:</b>',
    endGameMeta: (rounds: number, duration: string) =>
      `🗳 Ovoz berish raundlari: <b>${rounds}</b>\n⏱ O‘yin davomiyligi: <b>${duration}</b>`,
    endGameStatsHeader: '🏆 <b>O‘YINCHILAR STATISTIKASI (PLAYX GAME):</b>',
    statusHeader: '📌 <b>«MAFIYA» O‘YINI HOLATI</b>',
    helpText: [
      '🟣 <b>PLAYX GAME · «MAFIYA» QOIDALARI VA BUYRUQLARI</b>',
      '',
      '<b>Guruh buyruqlari:</b>',
      '• <code>/mafia</code> — o‘yinchilarni yig‘ishni boshlash (6–20 kishi)',
      '• <code>/mafiastatus</code> — joriy holat, bosqich va tiriklar ro‘yxati',
      '• <code>/mafiahelp</code> — qoidalar va buyruqlar',
      '• <code>/stopmafia</code> — joriy o‘yinni to‘xtatish (boshlovchi/admin)',
      '',
      '<b>Klassik rollar:</b>',
      '• 👑 <b>Don</b> — Mafiya boshlig‘i; tunda nishon tanlaydi va durangda hal qiladi',
      '• 🔫 <b>Mafiya</b> — har tun jamoa bilan nishonni tanlaydi',
      '• 🕵️ <b>Komissar</b> — har tun bir o‘yinchini tekshiradi',
      '• 🩺 <b>Shifokor</b> — har tun bir o‘yinchini (yoki o‘zini) himoya qiladi',
      '• 👤 <b>Tinch aholi</b> — kunduzi mafiyani topish va ovoz berishda qatnashadi',
      '',
      '<b>G‘alaba shartlari:</b>',
      '• Tinch aholi barcha Mafiya chiqarilganda g‘alaba qozonadi.',
      '• Mafiya qolgan tinch o‘yinchilar bilan tenglashganda g‘alaba qozonadi.',
    ].join('\n'),
  },
} as const;
