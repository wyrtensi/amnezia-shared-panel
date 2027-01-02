/**
 * Typed message dictionary for the web app.
 *
 * `ru` is the source of truth (the wording shipped today, verbatim). `en`
 * carries the English translations. The `satisfies Record<keyof typeof ru,
 * string>` guard below makes the two key sets identical at compile time: a key
 * present in one language but missing in the other, or an accidental extra key,
 * is a type error.
 *
 * Keys are flat, namespaced dot-strings. Values may contain `{var}`
 * placeholders that the provider's `t(key, vars)` interpolates.
 */

const ru = {
  // Language switch
  "lang.switch": "Сменить язык",

  // Theme toggle
  "theme.light": "Светлая тема",
  "theme.dark": "Тёмная тема",

  // Shared
  "common.cancel": "Отмена",
  "common.close": "Закрыть",
  "common.add": "Добавить",
  "common.adding": "Добавляем…",
  "common.edit": "Изменить",
  "common.save": "Сохранить",
  "common.name": "Название",
  "common.actions": "Действия",
  "common.noData": "Нет данных",
  "common.notFound": "Ничего не найдено",
  "common.loadFailed": "Не удалось загрузить данные",
  "common.downloadConf": "Скачать .conf",
  "common.downloadVpnFile": "Скачать .vpn",

  // Roles
  "role.user": "Пользователь",
  "role.admin": "Администратор",

  // Hint
  "hint.aria": "Подсказка",

  // Admin navigation / shell
  "nav.overview": "Обзор",
  "nav.users": "Пользователи",
  "nav.nodes": "Ноды и мосты",
  "nav.policy": "Политики",
  "nav.rules": "Маршрутизация",
  "nav.audit": "Журнал",
  "nav.logout": "Выйти",
  "admin.myKeys": "Мои ключи",
  "admin.version": "Версия",
  "admin.versionLinkAria": "Открыть версию {value} в репозитории",
  "admin.title": "Управление VPN",

  // Direct login page (server-side Google, when not behind Cloudflare)
  "login.title": "Вход в панель",
  "login.subtitle": "",
  "login.google": "Войти",
  "login.notAllowed":
    "Этот аккаунт не в списке доступа. Попросите администратора добавить вас.",
  "login.unavailable": "Сервис временно недоступен. Попробуйте ещё раз.",
  "login.failed": "Не удалось войти. Попробуйте ещё раз.",
  "login.logout": "Выйти",

  // Panel self-update (admin overview)
  "update.title": "Обновление панели",
  "update.current": "Текущая версия",
  "update.built": "собрано",
  "update.commit": "коммит",
  "update.button": "Обновить панель",
  "update.confirmTitle": "Обновить панель?",
  "update.confirmBody":
    "Панель скачает свежий образ, применит миграции БД и перезапустится. Возможен короткий перерыв в доступе (~1 минута). База данных резервируется автоматически перед обновлением.",
  "update.confirm": "Обновить",
  "update.running": "Идёт обновление…",
  "update.runningHint":
    "Панель может ненадолго стать недоступной и затем вернётся. Эту страницу можно просто обновить через минуту.",
  "update.scheduled": "Обновление запущено",
  "update.requestedBy": "запросил",
  "update.lastOk": "Последнее обновление прошло успешно",
  "update.lastFail": "Последнее обновление не удалось",
  "update.disabled": "Механизм обновления не установлен на сервере",
  "update.disabledHint":
    "Установите хост-воркер один раз: sudo bash infra/prod/install-updater.sh",
  "update.unacknowledged":
    "Запрос на обновление в очереди уже {age} (срок подтверждения {deadline} с): хост его не принял. Запрос остаётся в очереди и сам не повторяется.",
  "update.unacknowledgedHint":
    "Проверьте на хосте: systemctl status panel-updater.path panel-updater.service, затем scripts/repair-updater-units.sh --dry-run (ничего не меняет, показывает состояние юнитов и очереди). Исправлять нужно на хосте; панель запрос не повторяет.",
  "update.ageUnknown": "неизвестное время",

  // Route profiles (shared)
  "route.full_tunnel": "Весь трафик",
  "route.ru_blacklist": "В обход Рунета",

  // Protocols (shared)
  "protocol.awg2": "AWG 2.0",
  "protocol.awg3": "AWG 3.1",

  // Key states (status badge)
  "status.provisioning": "Создаётся",
  "status.active": "Активен",
  "status.blocked": "Блок",
  "emp.servers": "Серверы",
  "emp.serversDetails": "Подробнее о серверах: адреса, трафик и сервисы",
  "emp.connectionAddresses": "Адреса подключения",
  "emp.addressesShareQuota": "У всех адресов этой ноды общий лимит ключей.",
  "emp.nodeKeysUsed": "Вы создали ключей на ноде: {used}",
  "emp.nodeQuotaUsed": "Ключи: {used}/{limit}",
  "emp.serverOk": "Работает",
  "emp.serverBlocked": "Заблокирован",
  "emp.serverUnknown": "Нет данных",
  "emp.blockedSince": "с {since}",
  "status.disabled": "Отключён",
  "status.revoking": "Отзывается",
  "status.revoked": "Отозван",
  "status.failed": "Ошибка",

  // Device types
  "device.base": "Устройство",
  "device.unspecified": "Не указано",
  "device.android": "Android",
  "device.ios": "iPhone iPad (iOS)",
  "device.macos": "macOS MacBook",
  "device.windows": "Windows ПК",
  "device.linux": "Linux",
  "device.other": "Другое",
  // Base for the suggested key name. Separate from the card labels above
  // because "iPhone / iPad" is a fine label and a terrible key name.
  "device.name.android": "Android",
  "device.name.ios": "iPhone",
  "device.name.macos": "Mac",
  "device.name.windows": "ПК",
  "device.name.linux": "Linux",

  // Employee dashboard
  "emp.title": "Мои VPN-ключи",
  "emp.loadingProfile": "Загрузка профиля…",
  "emp.admin": "Администрирование",
  "emp.refresh": "Обновить",
  "emp.quotaUsage": "Лимит ключей",
  "emp.quotaPerNode": "До {limit} на каждом сервере",
  "emp.nodeAddress": "Адрес сервера",
  "emp.quotaTotal": "До {limit} на всех серверах вместе",
  "emp.requestMore": "Запросить больше",
  "emp.devices": "Устройства",
  "emp.newKey": "Новый ключ",
  "emp.noKeys": "Ключей пока нет",
  "emp.noKeysHint":
    "Создайте отдельный ключ для компьютера или телефона — это займёт пару секунд.",
  "emp.createFirst": "Создать первый ключ",
  "routes.sectionTitle": "Добавление правил в профиль",
  "routes.title": "Свои маршруты",
  "routes.subtitle": "Дополнительные адреса поверх базовых списков",
  "routes.hint":
    "Добавьте свои IP-адреса и подсети — они пойдут через VPN вместе с базовым списком профиля. Названия сайтов профиль не принимает — только адреса. Базовый список скрыт и подставляется автоматически. Изменения применяются при следующем экспорте конфигурации.",
  "routes.count": "Записей: {count}",
  "routes.ipLabel": "IP-адреса и подсети",
  "routes.ipPlaceholder": "например 1.2.3.4 или 10.0.0.0/8",
  "routes.save": "Сохранить маршруты",
  "routes.saving": "Сохранение…",
  "routes.saved": "Маршруты сохранены",
  "routes.saveFailed": "Не удалось сохранить маршруты",
  "routes.badIp": "Некорректный IP или подсеть",
  // Site names saved before profiles became addresses-only. Shown, not deleted
  // behind the user's back; the card's Save is what removes them.
  "routes.staleDomainsTitle": "Старые записи по названию сайта",
  "routes.staleDomainsBody":
    "Профиль направляет в VPN адреса, поэтому эти записи ни на что не влияют. Они показаны, чтобы вы их увидели; при следующем сохранении они будут удалены.",
  "routes.staleDomainsClear": "Убрать из списка",
  "routes.removeAria": "Удалить {value}",
  "routes.bl.desc":
    "В профиле «В обход Рунета» через VPN идут зарубежные сайты и сервисы из списка. Добавленные адреса тоже пойдут через VPN.",
  "emp.keyCreated": "Ключ создан",
  "emp.rotateConfirm":
    "Перевыпустить ключ с актуальными правилами? Старый конфиг перестанет работать — на устройстве нужно будет вставить новый ключ.",
  "emp.rotateToast":
    "Ключ обновляется. Когда статус станет «Активен», откройте «Показать ключ» и вставьте новый.",
  "emp.rotateFailed": "Не удалось обновить ключ",
  "emp.configRefreshToast":
    "Конфиг обновлён. Импортируйте его в приложение вместо старого подключения.",
  // The card's badge names the protocol the key was requested with; the
  // server may still have issued it in its AmneziaWG 2.0 compatibility mode.
  "emp.configRefreshUnavailable":
    "У этого ключа нельзя обновить конфиг: сервер выдал его в режиме совместимости с AmneziaWG 2.0.",
  "emp.configRefreshRetry":
    "Конфиг изменился, пока шло обновление. Попробуйте ещё раз.",
  "emp.configRefreshFailed": "Не удалось обновить конфиг",
  "emp.revokeConfirm": "Отозвать этот ключ? Устройство сразу потеряет доступ.",
  "emp.revoked": "Ключ отозван",
  "emp.revokeFailed": "Не удалось отозвать ключ",
  "emp.renameToast": "Ключ переименован",
  "emp.renameReissueToast":
    "Ключ переименован и перевыпускается. Когда статус станет «Активен», скачайте новый конфиг с новым именем.",
  "emp.renameFailed": "Не удалось переименовать ключ",
  "quota.cellsAria": "{used} из {limit} ключей",
  // In global mode the per-server row has no limit of its own to announce.
  "quota.cellsIssuedAria": "{used} ключей на этом сервере",
  "quota.noKeysOnServer": "нет ключей",
  "quota.cellIssued": "Ключ выпущен",
  "quota.cellFree": "Свободный слот",

  // Key card
  "keyCard.rulesSoftTitle": "Обновился список сайтов",
  "keyCard.rulesSoftBody":
    "Для режима «{profile}» обновился список сайтов. Текущее подключение работает как раньше — если какой-то сайт не открывается, скопируйте ключ или скачайте .vpn ниже и замените подключение в приложении.",
  "keyCard.rulesUpdatedTitle": "Рекомендуем обновить ключ",
  "keyCard.redownload": "Получить обновлённый ключ",
  "keyCard.rulesUpdatedBody":
    "Для режима «{profile}» обновился список сайтов для VPN. Текущее подключение продолжит работать, но лучше скопировать обновлённый ключ или скачать файл .vpn и заменить подключение в приложении.",
  "keyCard.rulesUpdatedNote": "Что изменилось: {note}",
  "keyCard.created": "Создан: ",
  "keyCard.lastSeen": "Активность",
  "keyCard.traffic": "Трафик: ",
  "keyCard.reissue": "Перевыпустить",
  "keyCard.reissueTip":
    "Выдать новый ключ с текущими правилами. Старый перестанет работать — переустановите конфиг на устройстве.",
  "keyCard.refreshConfig": "Обновить конфиг",
  // Not a reissue: same key, same server, same address. Only the AmneziaWG 3.1
  // parameters the client sends on its own change, so the old connection keeps
  // working until it is replaced.
  "keyCard.refreshConfigTip":
    "Новые параметры маскировки для этого устройства. Ключ остаётся прежним, старое подключение работает, пока вы не замените его новым конфигом.",
  "awgSettings.from.key": "от ключа",
  "awgSettings.from.userDevice": "от правила пользователя для устройства",
  "awgSettings.from.user": "от пользователя",
  "awgSettings.from.device": "от правила для устройства",
  "awgSettings.from.address": "от адреса",
  "awgSettings.from.node": "от сервера",
  "awgSettings.from.profile": "из профиля",
  "awgSettings.from.default": "по умолчанию",
  "awgSettings.from.keys": "у каждого ключа от его адреса и сервера",
  "awgSettings.from.levels": "от пользователя, адреса и сервера",
  "awgSettings.inheritLevels": "Наследовать от пользователя, адреса и сервера",
  "awgSettings.mtuInherit": "Наследовать: {mtu} ({source})",
  "awgSettings.mtuInheritUnknown": "Наследовать ({source})",
  "awgSettings.mtuOwn": "Своё значение",
  "awgSettings.mtuOwnHint": "От 1280 до 1420. Чтобы вернуть значение уровня выше, выберите «Наследовать».",
  "awgSettings.mtuInheritHint": "Сейчас {mtu} ({source}); меняется вместе с уровнем выше.",
  "awgSettings.mtuInheritHintUnknown": "Берётся {source}.",
  "awgSettings.inheritFrom": "Наследовать {source}: {profile}",
  "awgSettings.inheritKeyLevels": "Наследовать от адреса и сервера каждого ключа",
  "awgSettings.noProfile": "Без профиля",
  "awgSettings.summary": "Конфиг: {profile} ({profileSource}) · MTU {mtu} ({mtuSource})",
  "awgSettings.manual": "Свои настройки",
  "awgSettings.manualTip": "У ключа свой профиль или MTU (заданы у ключа, у пользователя или правилом для устройства). Проба такие настройки не проверяет.",
  "awgSettings.notProbed": "Не проверяется пробой",
  "awgSettings.reimportNote": "Изменения применятся при следующей выдаче конфига. Если конфиг уже импортирован на устройство, его нужно импортировать заново. Проба эти настройки не проверяет.",
  "awgSettings.resetAll": "Наследовать всё",
  "awgSettings.edit": "Параметры конфигурации",
  "awgSettings.keyTitle": "Параметры конфигурации ключа",
  "awgSettings.keyHint": "Видит только админ. Свои профиль и MTU этого ключа, важнее настроек пользователя, адреса и сервера.",
  "awgSettings.keyDialogDescription": "Свои профиль и MTU этого ключа. Они важнее настроек пользователя, адреса и сервера.",
  "awgSettings.userTitle": "Параметры конфигурации пользователя",
  "awgSettings.userDescription": "Общие профиль и MTU для ключей AWG 3.1 пользователя на всех серверах. Настройки ключа и правила для устройств пользователя имеют приоритет над общими настройками, а общие настройки — над настройками адреса и сервера.",
  "awgSettings.userSummary": "Профиль: {profile} · MTU: {mtu}",
  "awgSettings.inherits": "наследуется",
  "awgRules.title": "Правила для типов устройств",
  "awgRules.hint": "Свои профиль и MTU для ключей этого адреса с выбранным типом устройства. Настройки пользователя и ключа важнее правил.",
  "awgRules.none": "Правил нет: все устройства получают настройки адреса.",
  "awgRules.add": "Добавить правило для устройства",
  "awgRules.remove": "Удалить",
  "awgRules.summary": "Профиль: {profile} · MTU {mtu}",
  "awgRules.profileFromAddress": "как у адреса",
  "awgRules.empty": "Задайте профиль, MTU или оба.",
  "awgRules.userHint": "Свои профиль и MTU для ключей этого пользователя с выбранным типом устройства, на любом сервере. Правило важнее общих настроек пользователя, свои настройки ключа важнее правила.",
  "awgRules.userNone": "Правил нет: все устройства пользователя получают его общие настройки.",
  "awgRules.profileFromUser": "как у пользователя",
  "awgRules.profileFromKeys": "как у адреса и сервера ключа",
  "awgRules.count": "устройств: {count}",
  "awgUser.tab.profile": "Профиль и MTU",
  "awgUser.tab.devices": "Устройства",
  "awgUser.tab.keys": "Ключи",
  "awgUser.inEffect": "Сейчас действует",
  "awgUser.inEffectHint": "Что получит следующее скачивание каждого ключа AWG 3.1 пользователя и откуда это взято.",
  "awgUser.noKeys": "У пользователя нет действующих ключей AWG 3.1.",
  "clientParams.title": "Параметры клиента",
  "clientParams.open": "Параметры",
  "clientParams.keyAction": "Параметры клиента в конфиге ключа",
  "clientParams.nodeAction": "Параметры клиента: {name}",
  "clientParams.keyDescription": "Что получит следующее скачивание конфига этого ключа. Ключи, адреса, DNS и эндпоинты не показываются.",
  "clientParams.nodeDescription": "Что получает служебный ключ пробы на этом сервере, то есть что измеряет проба: только настройки адреса и сервера, без правил для устройств.",
  "clientParams.group.junk": "Мусорные пакеты (J)",
  "clientParams.group.server": "Размеры и заголовки (S, H)",
  "clientParams.group.signature": "Сигнатурные пакеты (I1–I5)",
  "clientParams.group.timings": "Дополнение и тайминги",
  "clientParams.group.mtu": "MTU",
  "clientParams.serverScope": "сервер",
  "clientParams.serverScopeTip": "Задаются сервером и должны с ним совпадать; профиль клиента их не меняет.",
  "clientParams.issued": "выдано узлом: {value}",
  "clientParams.issuedLegend": "Если значение отличается от исходного, под ним приглушённо показано то, что выдал узел.",
  "clientParams.copy": "Скопировать {name}",
  "clientParams.copied": "{name} скопирован",
  "clientParams.loadFailed": "Не удалось загрузить параметры.",
  "clientParams.retry": "Повторить",
  "clientParams.loading": "Загружаем параметры…",
  "clientParams.noSampleKey": "На этом сервере ещё нет служебного ключа пробы. Зарегистрируйте пробу и дождитесь её первого запуска: параметры появятся здесь.",
  "clientParams.unsupported": "Такие параметры есть только у ключей AWG 3.1.",
  "clientParams.keyNotFound": "Ключ не найден: возможно, он уже удалён.",
  "awgPin.title": "Закрепить за пользователем",
  "awgPin.hint": "Копирует профиль и MTU, которые сейчас получает этот ключ, в настройки владельца, и правки сервера и адреса его больше не затронут. Копируются настройки профиля, а не выпавшие значения: у каждого ключа они по-прежнему свои.",
  "awgPin.user": "Закрепить для пользователя",
  "awgPin.device": "Закрепить для устройств пользователя: {device}",
  "awgPin.deviceUnavailable": "У ключа не указан тип устройства, поэтому правило для типа задать нельзя.",
  "awgPin.confirmUser": "Закрепить для пользователя?",
  "awgPin.confirmDevice": "Закрепить для устройств пользователя «{device}»?",
  "awgPin.writes": "Будет записано: профиль {profile}, MTU {mtu}.",
  "awgPin.replaces": "Заменит текущее: профиль {profile}, MTU {mtu}.",
  "awgPin.replacesNothing": "Сейчас здесь ничего не задано.",
  "awgPin.fromKeyProfile": "Профиль задан у самого ключа: он тоже будет скопирован.",
  "awgPin.fromKeyMtu": "MTU задан у самого ключа: он тоже будет скопирован.",
  "awgPin.keptTypes": "Устройства с собственным правилом ({types}) сохранят своё правило.",
  "awgPin.reimport": "Применится к следующей выдаче конфигов пользователя; уже импортированные конфиги нужно импортировать заново.",
  "awgPin.confirm": "Закрепить",
  "awgPin.done": "Настройки закреплены",
  "awgPin.unchanged": "Значения уже такие: ничего не изменилось",
  "generator.title": "Параметры конфигурации",
  "generator.description": "Параметры применяются при выдаче и повторном скачивании. После изменения импортируйте конфигурацию в клиент заново.",
  "generator.target": "Область",
  "generator.node": "Сервер",
  "generator.inheritNode": "Наследовать настройки сервера",
  "generator.inheritDefault": "Наследовать настройки по умолчанию",
  "generator.preset": "Профиль",
  "generator.issued": "Исходный",
  "generator.dns_response": "Ответ DNS",
  "generator.dns_response_random_ttl": "Ответ DNS со случайным TTL",
  "generator.dns_response_randomized": "Ответ DNS (расширенная рандомизация)",
  "generator.dns_response_random": "Ответ DNS (случайный домен, TTL и IP)",
  "generator.dns_query": "Запрос DNS",
  "generator.stun": "STUN-запрос",
  "generator.no_i": "Без I-пакетов",
  "generator.none": "Без I-пакетов",
  "generator.randomized": "Случайный (DNS/STUN/шум + CPA + тайминги)",
  "generator.amnezia_default": "Стандарт AmneziaVPN (CPA 10–100)",
  "generator.custom": "Свой",
  "generator.mtu": "MTU клиента",
  "generator.jmaxGap": "Разница Jmax и Jmin (Jmax = Jmin + разница)",
  "generator.min": "Мин.",
  "generator.max": "Макс.",
  "generator.iMode": "Режим I",
  "generator.iCount": "Количество I",
  "generator.mixed": "DNS, STUN и шум вперемешку",
  "generator.noise": "Шум",
  "generator.cpa": "Дополнение содержимого (CPA)",
  "generator.timings": "Задать тайминги",
  "generator.invalid": "Проверьте значения и диапазоны.",
  "generator.saved": "Параметры сохранены",
  "generator.randomizeKeys": "Рандомизация ключей пользователей",
  "generator.randomizeKeysHint": "Вкл: у каждого ключа свои значения в стиле профиля. Выкл: у всех ключей одинаковые. У профиля «Свой» по умолчанию выключено.",
  "generator.randomizeKeysLegacyCustom": "Этот профиль «Свой» сохранён до появления переключателя: значения сейчас свои у каждого ключа. Любое изменение сделает их одинаковыми для всех ключей.",
  "generator.dns_query_aaaa": "Запрос DNS AAAA",
  "generator.dns_query_aaaa_full": "Запрос DNS AAAA + CPA и тайминги",
  "generator.dns_query_https": "Запрос DNS HTTPS",
  "generator.dns_query_https_full": "Запрос DNS HTTPS + CPA и тайминги",
  "generator.dns_query_burst": "Три запроса DNS",
  "generator.dns_query_burst_full": "Три запроса DNS + CPA и тайминги",
  "generator.dns_query_stun": "Запрос DNS + STUN",
  "generator.dns_query_stun_full": "Запрос DNS + STUN + CPA и тайминги",
  "generator.stun_dns_response": "STUN + ответ DNS (случайный домен, TTL и IP)",
  "generator.stun_dns_response_full": "STUN + ответ DNS (случайный домен, TTL и IP) + CPA и тайминги",
  "generator.noise_full": "Шум + CPA и тайминги",
  "generator.dns_response_randomized_full": "Ответ DNS (расширенная рандомизация) + CPA и тайминги",
  "generator.varied": "Свой профиль I-пакетов у каждого ключа",
  "generator.varied_full": "Свой профиль I-пакетов у каждого ключа + CPA и тайминги",
  "users.keyCreatedAt": "Создан",
  "users.keyConfigUpdatedAt": "Конфигурация обновлена",
  "keyCard.rename": "Переименовать",
  "keyCard.renameTitle": "Переименовать ключ",
  "keyCard.renameDesc":
    "Изменить название устройства, под которым этот ключ выпущен.",
  "keyCard.renameLabel": "Название устройства",
  "keyCard.renamePlaceholder": "Например, рабочий ноутбук",
  "keyCard.renameReissueTitle": "Ключ будет перевыпущен",
  "keyCard.renameReissueBody":
    "Новое название входит в подключение, которое видит клиент, поэтому текущий конфиг перестанет работать. Когда статус снова станет «Активен», скачайте новый конфиг.",
  "keyCard.renameQuietTitle": "Перевыпуск не потребуется",
  "keyCard.renameQuietBody":
    "У этого ключа название устройства не входит в имя подключения, которое видит клиент, — оно нигде не отображается. Текущий конфиг продолжит работать как раньше.",
  "keyCard.provisioning": "Создаётся…",
  "keyCard.showQr": "Показать QR-код",
  // The button's own label, kept short so the action row still wraps onto a
  // phone. The full wording stays on the tooltip and the aria-label.
  "keyCard.qrShort": "QR",
  "keyCard.qrAndLink": "QR-код и ссылка",
  "keyCard.revoke": "Отозвать ключ",
  "keyCard.copy": "Скопировать ключ",
  "keyCard.copying": "Копируем…",
  "keyCard.copied": "Скопировано",
  "keyCard.copyFail": "Не вышло",
  "keyCard.copyToast": "Ключ скопирован — вставьте его в AmneziaVPN",
  "keyCard.copyErrToast": "Не удалось скопировать ключ",
  "keyCard.fileOnly": "Только файлом",
  "keyCard.fileOnlyWhy":
    "Скачайте .vpn и откройте файл в AmneziaVPN.",

  // Create-key wizard
  "wizard.proto.awg3.label": "AmneziaWG 3.1",
  "wizard.proto.awg3.desc": "Защита заголовков и трейлеры (рекомендуется)",
  "wizard.proto.awg2.label": "AmneziaWG 2.0",
  "wizard.proto.awg2.desc": "Совместимость со старыми клиентами",
  "wizard.route.full_tunnel.desc": "Всё соединение идёт через VPN",
  "wizard.route.easySetup": "Лёгкая настройка",
  "wizard.route.noQr": "Отсутствует QR-код",
  "wizard.route.ru_blacklist.desc":
    "Через VPN идут только зарубежные сайты и сервисы. Ключ необходимо периодически обновлять и вставлять заново, чтобы список зарубежных источников оставался свежим.",
  "wizard.recommended": "Рекомендуется",
  "wizard.awg3Hint": "Требуется AmneziaVPN {version}+",
  "wizard.rulesNotActive": "Правила ещё не активированы",
  "wizard.profileDisabled": "Выбор профиля отключён администратором",
  "wizard.createFailed": "Не удалось создать ключ",
  "wizard.title": "Новый VPN-ключ",
  "wizard.desc": "Один ключ предназначен для одного устройства.",
  "wizard.deviceType": "Тип устройства",
  "wizard.namePlaceholder": "Например, рабочий ноутбук",
  "wizard.nameDisplay": "Отображение ключа в клиенте",
  "wizard.nameDisplayHint":
    "Из чего собрать название подключения в приложении AmneziaVPN. Задаётся при создании ключа и позже не меняется.",
  "wizard.nameDisplay.server": "Название сервера",
  "wizard.nameDisplay.label": "Название ключа",
  "wizard.nameDisplay.number": "Номер ключа",
  "wizard.nameDisplayPreview": "В клиенте: {value}",
  "wizard.server": "Сервер",
  "wizard.endpoint": "Адрес сервера",
  "wizard.endpointHint": "При необходимости выберите другой сервер",
  "emp.serverViaBridge": "{name} через мост",
  "wizard.serverPlaceholder": "Выберите сервер",
  "wizard.serverQuota": "ключей {used}/{limit}",
  // Global mode has no per-server denominator to show, only the count.
  "wizard.serverKeys": "ключей {used}",
  "wizard.serverQuotaHint":
    "Лимит ключей считается по каждому серверу отдельно. Сервер, где лимит уже выбран, выбрать нельзя.",
  "wizard.serverQuotaHintGlobal":
    "Лимит общий на все серверы: занято {used} из {limit}.",
  "wizard.serverFull": "На этом сервере лимит ключей уже исчерпан.",
  "wizard.poolFull": "Общий лимит ключей исчерпан.",
  "wizard.protocol": "Протокол",
  "wizard.protocolHint":
    "AmneziaWG 3.1 маскирует заголовки и добавляет случайные трейлеры — сложнее обнаружить. 2.0 оставлен для старых клиентов.",
  "wizard.routing": "Маршрутизация",
  "wizard.routingHint":
    "Определяет, какой трафик идёт через VPN. Профиль вшивается в ключ при создании — позже его можно сменить только перевыпуском.",
  "wizard.routingLocked":
    "Администратор разрешил только «Весь трафик». Остальные профили недоступны.",
  "wizard.creating": "Создаём…",
  "wizard.create": "Создать ключ",

  // "How do I make a key?" dialog — the form only. Anything about installing
  // the client or connecting belongs to install.* instead.
  "keyHelp.button": "Не понятно как создать ключ ←",
  "keyHelp.title": "Как создать ключ",
  "keyHelp.desc": "Что значит каждое поле в форме создания ключа.",
  "keyHelp.deviceOneEach":
    "На каждое устройство нужен свой ключ. Один ключ на два устройства работает нестабильно: они мешают друг другу, и соединение может прерываться.",
  "keyHelp.sampleNode": "локация",
  "keyHelp.thenConnect": "Как подключиться →",
  "keyHelp.deviceBody":
    "Выберите устройство, на котором будете подключаться. Один ключ — одно устройство; для второго создайте ещё один.",
  "keyHelp.nameBody":
    "Как вы сами будете отличать этот ключ от других. Можно оставить как есть.",
  "keyHelp.namesBody":
    "Это то, как ключ будет отображаться у вас в приложении, чтобы не запутаться. Строка «в клиенте» показывает предпросмотр.",
  "keyHelp.serverBody":
    "Лучше всегда выбирать рекомендуемый. Обычно доступно несколько локаций, можете выбрать любую.",
  "keyHelp.alwaysWorks": "стандарт, стабильность",
  "keyHelp.noGuarantee": "без гарантий",
  "keyHelp.routingBody":
    "Самый надёжный вариант. Если у вас что-то не работает — выбирайте его.",
  "keyHelp.profilesIntro":
    "В профиле «В обход Рунета» список адресов хранится в ключе.",
  "keyHelp.blacklistBody":
    "Через VPN идут только зарубежные сайты и сервисы из списка. Периодически обновляйте ключ и заново добавляйте его в AmneziaVPN, чтобы получить свежий список. Скопируйте ключ и вставьте его в приложение или откройте скачанный файл .vpn. QR-кода для этого профиля нет.",
  "keyHelp.troubleTitle": "Если есть проблемы в работе",
  "keyHelp.troubleBody":
    "Смените сервер или переключите маршрутизацию на «Весь трафик». Если у вас мобильный интернет, переход на Wi-Fi часто решает проблемы с доступом.",

  // The step between "ключ создан" and the connection guide, shown to a regular
  // user after their first key. Its own namespace, not install.*:
  // that prefix is the guide, and the guide has a copy budget this dialog is
  // not part of. Deliberately says WHY the old client fails — a user who opens
  // it, sees it start and assumes all is well is the case this exists for.
  "installReminder.title": "Обязательный шаг: приложение AmneziaVPN",
  "installReminder.desc":
    "Ключ создан. Осталось одно действие, без него подключения не будет.",
  "installReminder.headline":
    "Установите AmneziaVPN — или обновите то, что уже стоит",
  "installReminder.mandatory":
    "Это обязательный шаг. Без него VPN работать не будет.",
  "installReminder.why":
    "Ключ выдан по протоколу AmneziaWG 3.1, а его понимает только AmneziaVPN версии {version} или новее. Приложение постарше такой ключ просто не примет.",
  "installReminder.looksFine":
    "Старое приложение при этом спокойно запустится и будет выглядеть рабочим — соединения всё равно не будет. Поэтому обновиться нужно даже тогда, когда AmneziaVPN у вас уже установлен.",
  "installReminder.confirm": "Я прочитал, действуем",
  // Round two. The first «Далее» does not proceed, it asks again: the box
  // unticks itself and the button turns into a doubt the user has to answer.
  "installReminder.confirmAgain": "Теперь точно прочитал",
  "installReminder.doubt": "Не верю, что прочитал",
  "installReminder.next": "Далее",
  // Read out by the dialog's live region when round two starts. The button the
  // user just pressed renames itself and goes disabled under their finger; a
  // screen reader would otherwise keep announcing the old name.
  "installReminder.challenge":
    "Ещё раз: отметьте галочку, что прочитали. Кнопка «Далее» пока недоступна.",
  "installReminder.nextHint":
    "По кнопке «Далее» откроется инструкция: что скачать для вашего устройства и как добавить ключ.",

  // Update notice: the poster in front of an existing key (QR, clipboard,
  // config file). Wording stays plain — the picture carries the tone, and the
  // sentence under it has to be the part somebody actually reads.
  "updateNotice.title": "Обновите приложение перед вводом ключа",
  "updateNotice.posterAlt":
    "Плакат: «А ты обновил Amnezia перед вводом ключа?!»",
  "updateNotice.why":
    "Ключ читается только AmneziaVPN {version} и новее.",
  "updateNotice.looksFine":
    "Старое приложение запустится, будет выглядеть исправным и просто не подключится.",
  "updateNotice.signLabel": "Распишитесь",
  "updateNotice.signHint": "пальцем или мышью",
  "updateNotice.clear": "Стереть",
  "updateNotice.cannotSign": "Не получается расписаться?",
  "updateNotice.fallbackLabel": "Подтверждаю: приложение обновлено",
  "updateNotice.agree": "Согласовано",
  "updateNotice.stamp": "Согласовано",
  "updateNotice.bandWaiting": "Кнопка оживёт после подписи",
  "updateNotice.bandReady": "Подпись принята",

  // Config download dialog
  "config.keyCopied": "Ключ скопирован",
  "config.copyFailed": "Не удалось скопировать",
  "config.copyTooLong": "Ключ слишком длинный для вставки в AmneziaVPN. Скачайте файл .vpn и откройте его в приложении.",
  "config.title": "Ключ: {label}",
  "config.refreshedHint":
    "Это обновлённый конфиг. Импортируйте его и удалите прежнее подключение в приложении — до замены оно продолжает работать.",
  "config.refreshedImportHint":
    "Ранее импортированное подключение продолжает использовать прежний адрес. Импортируйте обновлённый ключ, чтобы заменить его.",
  "config.desc":
    "Вставьте ссылку в AmneziaVPN («Подключиться по ссылке») или отсканируйте QR-код камерой телефона.",
  "config.descSplit": "Скопируйте ключ и вставьте его в AmneziaVPN («Подключиться по ссылке») или скачайте файл .vpn и откройте его в приложении.",
  "config.descFileOnly": "Скачайте файл и откройте его в AmneziaVPN.",
  "config.loadFailed": "Не удалось загрузить ключ.",
  "config.connectionKey": "Ключ подключения (vpn://)",
  "config.done": "Готово",
  "config.copy": "Копировать",
  "config.qr": "QR-код",
  "config.qrAlt": "QR-код для подключения",
  "config.qrHint": "Наведите камеру телефона на код — откроется AmneziaVPN",
  "config.qrZoom": "Размер QR-кода",
  "config.qrZoomHint":
    "Не сканируется? Разверните код на весь экран — и на мониторе, и на экране ноутбука это помогает больше всего.",
  "config.qrMaximize": "Развернуть код на весь экран",
  "config.qrFullscreen": "QR-код на весь экран",
  "config.qrAudienceLabel": "Чем будете сканировать?",
  "config.qrForCamera": "Камера телефона",
  "config.qrForApp": "Приложение VPN",
  "config.qrForAwg": "AmneziaWG",
  // Names AmneziaVPN only: whether Default VPN's shipped scanner reads this
  // format has not been confirmed on a device (see qrFrames.ts), so this must
  // not promise it does.
  "config.qrHintApp":
    "В приложении AmneziaVPN нажмите «Добавить» → «Сканировать QR-код» и наведите камеру на этот код",
  "config.qrHintAwg":
    "В приложении AmneziaWG используйте импорт по QR-коду — это обычный конфиг WireGuard, а не контейнерный формат приложения AmneziaVPN",
  "config.qrAppWarning":
    "Этот код понимает только само приложение. Обычная камера его не откроет.",
  "config.qrAwgWarning":
    "Обычная камера прочитает этот код, но покажет только текст конфига — импорт сработает только через QR-сканер в самом приложении AmneziaWG.",
  "config.qrSwitchToApp":
    "Сканируете из самого приложения AmneziaVPN? Откройте код для приложения",
  "config.qrSwitchToAwg":
    "Используете приложение AmneziaWG? Откройте код для него",
  "config.qrSwitchToCamera":
    "Сканируете обычной камерой телефона? Вернитесь к коду для камеры",
  "config.qrFrameModeAria": "Режим показа кадров",
  "config.qrFrameModeAnimated": "Анимация",
  "config.qrFrameModeStatic": "Статика",
  "config.qrFramesLoop":
    "Кадры сменяются сами и повторяются по кругу — держите камеру на коде, пока приложение не соберёт все кадры",
  "config.qrFramesManual":
    "Кадр стоит на месте — переключайте кадры стрелками, пока приложение не соберёт все",
  "config.qrFrameCounter": "Кадр {current} из {total}",
  "config.qrFramePrev": "Предыдущий кадр",
  "config.qrFrameNext": "Следующий кадр",
  "config.qrFramesFailed": "Не удалось загрузить код для приложения",
  "config.qrFramesRetry": "Попробовать снова",
  "config.fileOnlyTitle": "Этот профиль работает только через файл",
  "config.fileOnlyBody":
    "Откройте файл в AmneziaVPN (Добавить → Из файла).",
  "config.otherFormat": "Другой формат файла",
  "config.fileShapesHint":
    "Файл .conf нужен для awg-quick на Linux и роутеров с AmneziaWG. В приложении он тоже откроется, но подключение всё равно будет называться «Server 1».",

  // Install guide dialog (user page)
  "install.button": "Как подключиться",
  // Short form for the key card, where the full phrase would crowd the name it
  // sits beside.
  "keyCard.guideShort": "Инструкция",
  "install.title": "Установка AmneziaVPN и подключение",
  "install.desc":
    "Три шага: поставить приложение, добавить ключ, что делать, если не работает.",
  "install.opensNewTab": "Откроется в новой вкладке",
  "install.latestVersion": "Последняя версия: {version}",
  "install.linksUnavailable":
    "Не удалось получить ссылки. Обновите страницу или попробуйте позже.",
  "install.linksStale":
    "Не удалось проверить выпуск. Кнопки ведут на страницу выпусков.",

  "install.installTitle": "Установите приложение",
  "install.platform.windows": "Windows",
  "install.platform.macos": "macOS",
  "install.platform.linux": "Linux",
  "install.platform.android": "Android",
  "install.platform.ios": "iPhone и iPad",
  "install.chooseTitle": "Выберите устройство",
  "install.showQr": "Показать QR",
  "install.qrAlt": "QR-код со ссылкой на приложение",
  "install.qrHint":
    "Наведите камеру телефона — откроется страница приложения.",
  "install.videoTitle": "Видео с разбором",
  "install.videoSoon": "Видео появится здесь позже.",
  "install.chooseHint": "Выберите устройство выше.",
  // One platform per line, no commas: in a three-up grid this label is the
  // only one that wraps, and comma-separated it broke wherever the column
  // happened to end ("Windows" / ", macOS, Linux"). The card names three
  // things, so it lists three.
  "install.group.desktop": "Windows\nmacOS\nLinux",
  "install.group.android": "Android",
  "install.group.ios": "iPhone и iPad (iOS)",
  "install.pickFile": "Выберите файл для своей системы",
  "install.iosAmneziaTitle": "Если ваш аккаунт Apple не российский",
  "install.iosAmneziaBody":
    "Тогда можно поставить сам AmneziaVPN — он умеет больше. Из российского App Store он скрыт.",
  "install.iosAmneziaOpen": "Открыть AmneziaVPN в App Store",
  "install.iosAmneziaWgTitle": "Используете WireGuard-клиент?",
  "install.iosAmneziaWgBody":
    "AmneziaWG читает конфиг WireGuard, а не формат AmneziaVPN.",
  "install.iosAmneziaWgOpen": "Открыть AmneziaWG в App Store",
  "install.desktopNote":
    "Запустите скачанный файл и следуйте установщику.",
  // AmneziaVPN keeps running beside the clock after its window is closed, so
  // the installer refuses and Retry alone changes nothing. The menu items are
  // quoted as the Russian build spells them; "Retry" is carried in brackets
  // because that button is often left in English.
  //
  // The title names no operating system and the steps say "next to the clock"
  // rather than "in the Windows tray": the screenshots are Windows because that
  // is what was to hand, but a desktop client that survives its own window can
  // refuse the same way anywhere, and a reader who has the warning in front of
  // them should not have to decide whether this note is about their machine.
  "install.busyTitle": "Установщик выдаёт предупреждение?",
  "install.busyStep1":
    "Нажмите правой кнопкой по значку AmneziaVPN рядом с часами.",
  "install.busyStep2": "Выберите «Закрыть AmneziaVPN».",
  "install.busyStep3":
    "Вернитесь в установщик и нажмите «Повторить» (Retry).",
  "install.busyWarningAlt": "Окно установщика: AmneziaVPN запущена",
  "install.busyTrayAlt": "Меню значка AmneziaVPN в трее Windows",
  "install.iosNote":
    "В российском App Store приложение называется Default VPN — ставьте его.",
  // Says only what is known. What a client does with a profile key on iOS has
  // not been checked on a device, and a claim a user acts on has to be one we
  // can stand behind.
  "install.iosProfileWarning":
    "На iPhone и iPad профили маршрутизации недоступны — создавайте ключ «Весь трафик».",
  "install.versionNote":
    "Ключи AmneziaWG 3.1 работают в клиенте {version} или новее.",
  "install.apkTitle": "Google Play не открывается?",
  "install.apkIntro":
    "Поставьте официальный APK AmneziaVPN со страницы выпусков.",
  "install.apkStep1": "Нажмите кнопку ниже и дождитесь загрузки.",
  "install.apkStep2":
    "Откройте скачанный файл: шторка загрузок или «Файлы» → «Загрузки».",
  "install.apkStep3":
    "Разрешите установку из источника, если Android попросит, и нажмите «Установить».",
  "install.apkDownload": "Скачать APK",
  "install.apkOtherBuilds":
    "32-битное устройство или Android 9-10? Выберите файл на странице выпуска.",

  "install.modeLabel": "Подробность инструкции",
  "install.modeSimple": "Простая",
  "install.modeAdvanced": "Расширенная",
  "install.longKeyBody":
    "Ключ с профилем очень длинный — мессенджер его обрежет. Откройте этот сайт на самом телефоне и скопируйте ключ там.",
  "install.longKeyFile": "Или отправьте на телефон файл .vpn.",
  "install.addTitle": "Добавьте ключ",
  "install.addStep1": "На карточке ключа нажмите «Копировать».",
  "install.addStep2": "В приложении: «+» → «Вставить», вставьте ключ.",
  "install.addStep3": "Нажмите «Подключиться».",

  "install.fileTitle": "Второй способ: файл .vpn",
  "install.fileBody":
    "Кнопка «.vpn» сохраняет ключ файлом. Откройте его в приложении — подключение появится со своим названием.",
  "install.fileSplitBest":
    "Если ключ профиля «В обход Рунета» слишком длинный для вставки, скачайте и откройте файл .vpn.",
  "install.fileHow":
    "Обычный WireGuard этот файл не откроет — нужен AmneziaVPN.",
  "install.fileConfFallback":
    "Файл .conf нужен для awg-quick на Linux и роутеров с AmneziaWG. Обычный WireGuard не откроет и его, а приложение переименует подключение.",

  "install.fileStep1": "На карточке ключа нажмите «.vpn».",
  "install.fileStep2":
    "В AmneziaVPN нажмите «+» → «Импортировать из файла» и выберите скачанный файл.",
  "install.fileStep3": "Нажмите «Подключиться».",
  "install.routesWhy":
    "На профиле с ограничениями нужный сайт может не открыться. Добавьте его IP-адрес здесь — он пойдёт через VPN.",
  "install.routesWhenNot":
    "Для «Весь трафик» не нужен. Правила попадут в ключ при следующем экспорте.",
  "install.fixTitle": "Если не работает",
  "install.fixServer": "Создайте ключ на другом сервере.",
  "install.fixFullTunnel":
    "Попробуйте ключ «Весь трафик» — так видно, дело в сети или в правилах.",
  "install.fixAmneziaDns":
    "В настройках AmneziaVPN выключите «Использовать DNS-серверы Amnezia»: с ней подключение есть, а сайты не открываются.",
  "install.fixUpdate":
    "Обновите AmneziaVPN: устаревший клиент — частая причина отказа.",
  // The last thing in the guide, and behind the detailed switch: the reader who
  // wants rules by site name has to give up the profile to get them.
  "install.sitesTitle": "Правила по названию сайта",
  "install.sitesBody":
    "Профиль направляет в VPN адреса, а не названия сайтов. Если правило нужно именно по названию — возьмите ключ «Весь трафик» и добавьте сайты в самом приложении: там оно само находит их адреса на устройстве.",
  "install.sitesWhere":
    "В AmneziaVPN: «Настройки» → «Соединение» → «Раздельное туннелирование сайтов».",
  "quota.sent": "Запрос отправлен администратору",
  "quota.sendFailed": "Не удалось отправить запрос",
  "quota.title": "Дополнительные ключи",
  "quota.desc": "Запросите увеличение лимита ключей у администратора.",
  "quota.additional": "Сколько ещё слотов под ключи запросить",
  "quota.target": "Для какого сервера",
  "quota.targetAll": "Все серверы",
  "quota.currentLimit": "Сейчас доступно: {limit}",
  "quota.willBecome": "Станет {total} на каждом сервере",
  "quota.willBecomeNode": "Станет {total} на сервере «{node}»",
  "quota.willBecomeTotal": "Станет {total} на все серверы вместе",
  "quota.reason": "Обоснование",
  "quota.reasonPlaceholder":
    "Например: рабочий ноутбук и телефон, ключей на всех не хватает.",
  "quota.reasonOptional": "Необязательно, но желательно кратко пояснить.",
  "quota.sending": "Отправляем…",
  "quota.submit": "Отправить запрос",

  // Traffic
  "traffic.rangeToday": "Сегодня",
  "traffic.range7": "7 дней",
  "traffic.range30": "Месяц",
  "traffic.noData": "Нет данных о трафике за период",
  "traffic.none": "Трафика ещё не было",
  "traffic.total": "Всего: ",
  "traffic.received": "Принято",
  "traffic.sent": "Отправлено",

  // Node select
  "nodeSelect.allNodes": "Доступны все ноды",
  "nodeSelect.noNodes": "Нет доступных нод",

  // Protocol select
  "protoSelect.recommended": "рекомендуется",
  "protoSelect.legacy": "legacy",
  "protoSelect.unsupported": "не поддерживается",

  // Admin data (toasts)
  "adminData.actionDone": "Действие выполнено",
  "adminData.actionFailed": "Ошибка выполнения действия",

  // Admin overview
  "ov.stateActive": "Активные",
  "ov.stateDisabled": "Отключённые",
  "ov.stateProvisioning": "Создаются",
  "ov.stateRevoking": "Отзываются",
  "ov.stateRevoked": "Отозванные",
  "ov.stateFailed": "С ошибкой",
  "ov.activeKeys": "Активные ключи",
  "ov.onlineNow": "Онлайн сейчас",
  "ov.totalTraffic": "Суммарный трафик",
  "ov.users": "Пользователи",
  "ov.usersSub": "{active} активных · {disabled} отключено",
  "ov.nodesHealthy": "Ноды (в норме)",
  "ov.quotaRequests": "Запросы лимита",
  "ov.byProtocol": "По протоколу",
  "ov.byRouting": "По маршрутизации",
  "ov.byStatus": "По статусу",
  "ov.trafficSummary": "Трафик за период",
  "ov.serversTitle": "Серверы",
  "ov.noServers": "Серверы ещё не добавлены",
  "ov.checksFailing": "с ошибкой: {count}",
  // The overview's dead-weight block. Counted per KEY: a key is what occupies a
  // peer slot on a node, and it is what the cleanup removes. The list under it
  // is per user, because that is where the cleanup is performed.
  "ov.staleKeysTitle": "Протухшие ключи ({days}+ дней без хендшейка)",
  "ov.staleKeysSub": "у {users} польз.",
  "ov.staleKeysNever": " · {count} ни разу не подключались",
  "ov.staleKeysNone":
    "Каждый выданный ключ выходил на связь за последние {days} дней.",
  // Says out loud which keys the number above does NOT include, so a fresh key
  // is never mistaken for one the criterion missed.
  "ov.staleKeysFreshNote":
    "Не в счёт: новых ключей без подключений — {count}. Им меньше {days} дней.",
  "ov.staleKeysOf": "{stale} из {held} ключей",
  "ov.staleOldest": "дольше всего: {age}",
  "ov.showAll": "Показать всех",
  "ov.quotaReqTitle": "Запросы на увеличение лимита",
  "ov.colEmployee": "Сотрудник",
  "ov.colTarget": "Сервер",
  "ov.quotaTargetAll": "Все серверы",
  "ov.quotaReplacesPerNode":
    "Одобрение заменит персональные лимиты по серверам ({count}).",
  // S4: a request raised before the switch to a shared pool still names a
  // server; the admin must see that approving it now raises the total instead.
  "ov.quotaTargetCoerced":
    "Запрос был создан для сервера «{node}». Сейчас лимит общий — одобрение поднимет общий лимит.",
  "ov.colNewLimit": "Новый лимит",
  "ov.colLimitChange": "Лимит: сейчас → запрос",
  "ov.colReason": "Обоснование",
  "ov.colDate": "Дата",
  "ov.approve": "Одобрить",
  "ov.reject": "Отклонить",
  "ov.noRequests": "Новых запросов на расширение лимита нет",

  // Admin users
  "users.deact.admin_offboard": "отключён вручную",
  "users.deact.access_removed": "доступ Cloudflare отозван",
  "upolicy.allowKeyCreation": "Создание ключей",
  "upolicy.allowNodeSelection": "Выбор ноды",
  "upolicy.useBridge": "Использовать мост",
  "upolicy.allowRouteProfileSelection": "Выбор маршрутизации",
  "upolicy.allowCustomRoutes": "Свои маршруты",
  "upolicy.allowConfigRedownload": "Повторная загрузка",
  "upolicy.allowQrDownload": "QR-коды",
  "upolicy.allowConfDownload": "Скачивание .conf",
  "upolicy.allowSelfRevoke": "Самостоятельный отзыв",
  "upolicy.showLastUsed": "Дата активности",
  "upolicy.showTraffic": "Объём трафика",
  "upolicy.showNodeAddress": "Адрес сервера",
  "upolicy.showInstallReminder": "Напоминание про установку",
  "upolicy.showUpdateNotice": "Расписка перед ключом",
  "users.noticesReset": "Показать напоминания заново",
  "users.noticesTip":
    "Подписано: установка {install} из {installOf}, обновление {update} из {updateOf}. Сброс вернёт оба окна этому пользователю.",
  "users.noticesResetConfirm":
    "Показать {email} напоминание про установку и расписку про обновление заново?",
  "users.filter.all": "Все",
  "users.filter.inactive": "Неактивные ({days}д)",
  "users.filter.stalekeys": "С протухшими ключами",
  "users.filter.online": "Онлайн сейчас",
  "users.filter.nokeys": "Без ключей",
  "users.filter.admins": "Администраторы",
  "users.filter.disabled": "Отключённые",
  "users.filter.bridged": "Через мост",
  "users.filter.bridgepending": "Ждут конфига с мостом",
  "users.sort.name": "По имени",
  "users.sort.activity": "По активности",
  "users.sort.keys": "По числу ключей",
  "users.sort.traffic": "По трафику",
  "users.sort.stale": "По протухшим ключам",
  "users.domainFilterAll": "Все домены",
  "users.title": "Пользователи и ключи",
  "users.summary": "{users} польз. · {keys} ключей",
  "users.summaryShown": " · показано {shown}",
  "users.searchPlaceholder": "Поиск по имени или e-mail…",
  "users.addBtn": "Пользователь",
  "users.noUsers": "Пользователей пока нет",
  "users.selectLeft": "Выберите пользователя слева",
  "users.added": "Пользователь добавлен",
  "users.addFailed": "Не удалось добавить",
  "users.roleAdminLabel": "назначить администратором",
  "users.roleRemoveLabel": "снять роль",
  "users.roleConfirm": "Точно {label} {email}?",
  // Step 1 of the ladder: disables the account and revokes its keys. This is
  // reversible (see "Восстановить") -- it must NOT read as an eventual
  // deletion, which is a second, separate button pressed on the account once
  // it is already disabled.
  "users.offboardConfirm":
    "Отключить {email}? Аккаунт будет отключён, а его ключи отозваны. Это можно отменить, восстановив пользователя.",
  "users.keysWord": "ключей",
  "users.onlineCount": "{count} онлайн",
  // S7: the button now covers both the number and the server list.
  "users.limitNode": "Лимиты и серверы:",
  "users.limitModeGlobalShort": "общий",
  "users.limitModePerNodeShort": "на сервер",
  "users.default": "по умолч.",
  "users.policies": "Политики",
  "users.removeAdmin": "Снять админа",
  "users.makeAdmin": "Сделать админом",
  "users.reinstate": "Восстановить",
  "users.delete": "Удалить",
  // Step 2 of the ladder: shown only on an already-disabled account, and
  // irreversible unlike the button above.
  "users.deletePermanently": "Удалить навсегда",
  "users.deletePermanentlyConfirm":
    "Удалить {email} навсегда? Это нельзя отменить: запись пользователя и его ключи будут удалены из панели. Останется только запись в журнале аудита — сам аккаунт восстановить будет нельзя.",
  "users.statKeys": "Ключей",
  "users.statActive": "Активных",
  "users.statOnline": "Онлайн",
  "users.statTraffic": "Трафик",
  "users.keys": "Ключи",
  "users.keysHint":
    "Управление ключами пользователя: отключить приостанавливает доступ обратимо, отозвать удаляет пира навсегда.",
  "users.keyBtn": "Ключ",
  "users.noUserKeys": "У пользователя ещё нет ключей",
  "users.keyLastSeenTip": "Последнее подключение этого ключа",
  "users.online": "Онлайн",
  "users.offline": "Оффлайн",
  // Same state the employee's key card reports, so it stays as optional here
  // as it is there: the key still works on the rules it was issued with.
  "users.rulesOutdatedTip": "Правила обновились — ключ можно перевыпустить",
  "users.disable": "Отключить",
  "users.disableConfirm": "Отключить «{label}»?",
  "users.enable": "Включить",
  "users.enableConfirm": "Включить «{label}»?",
  "users.exportConfig": "Экспорт конфигурации",
  "users.revoke": "Отозвать",
  "users.purge":
    "Удалить из панели",
  "users.purgeConfirm":
    "Удалить ключ «{{label}}» из панели совсем? На ноде его уже нет. Исчезнет сама запись и вся её статистика — останется только запись в журнале аудита. Отменить нельзя.",
  "users.revokeConfirm": "Отозвать «{label}» безвозвратно?",

  // Per-user cleanup of stale keys. Every claim below is what the dialog
  // actually does: N separate calls to the existing per-key revoke action, the
  // same one the row's trash button makes. It never purges and never touches a
  // key the staleness rule did not select.
  "users.staleBadge": "протухших: {count}",
  "users.staleKeyTip": "Протухший ключ",
  "users.staleIdleWhy": "последний хендшейк: {age}",
  "users.staleNeverWhy": "ни разу не подключался · создан {age}",
  // Revoked-key cleanup. Deliberately a different word from the revoke that
  // precedes it: revoking frees the slot, this removes the record.
  "users.keyPurgeAllBtn": "Очистить отозванные · {count}",
  "users.keyPurgeCleanupBtn": "Отозванные · {count}",
  "users.keyPurgeTitle": "Удалить отозванные ключи из панели",
  "users.keyPurgeDesc":
    "Отозванный ключ уже не работает — пир удалён с сервера. Остаётся строка о нём вместе с историей трафика; здесь она удаляется. Кого чистим: {name}.",
  "users.keyPurgeEveryone": "все пользователи",
  "users.keyPurgeWillTitle": "Что исчезнет",
  "users.keyPurgeWill":
    "Сама запись о ключе, его история трафика и незавершённые задания по нему. Отменить нельзя: после этого о ключе помнит только журнал аудита.",
  "users.keyPurgeKeepsTitle": "Что останется",
  "users.keyPurgeKeeps":
    "Пользователь, его рабочие ключи и лимиты. В журнале появится запись admin.keys.purge с владельцем, сервером, названием устройства и датами — чтобы и через месяц можно было ответить, что это был за ключ.",
  "users.keyPurgeSkipsTitle": "Чего это не коснётся",
  "users.keyPurgeSkips":
    "Только ключи в состоянии «отозван». Рабочий или отключённый панель удалить не даст: его пир может быть ещё жив на сервере, а найти его там можно лишь по названию, которое хранит эта самая строка.",
  "users.keyPurgeConfirm": "Удалить · {count}",
  "users.keyPurgeBusy": "Удаляем…",
  "users.keyPurgeDone": "Удалено ключей: {ok}",
  "users.keyPurgeDonePartial": "Удалено: {ok}, не вышло: {failed}",
  "users.staleCleanupBtn": "Протухшие ({count})",
  "users.staleTitle": "Отозвать протухшие ключи",
  "users.staleDesc":
    "Ключи {name} без хендшейка более {days} дней. Снимите отметку с тех, которые трогать не нужно.",
  "users.staleWillTitle": "Что произойдёт",
  "users.staleWill":
    "Каждый отмеченный ключ будет отозван по отдельности: пир удаляется с сервера, конфигурация перестаёт работать, слот на ноде освобождается. Каждый отзыв ставится в очередь и пишется в журнал аудита.",
  "users.staleKeepsTitle": "Что останется",
  "users.staleKeeps":
    "Запись ключа, история трафика и аудит. Это не «Удалить из панели»: ничего не стирается безвозвратно, и пользователь может выпустить новый ключ.",
  "users.staleSkipsTitle": "Чего действие не сделает",
  "users.staleSkips":
    "Не тронет ключи с хендшейком за последние {days} дней, новые ключи без подключений моложе {days} дней и ключи не в состоянии «активен» или «отключён».",
  "users.staleSelectAll": "Отметить все",
  "users.staleClearAll": "Снять все",
  "users.staleConfirm": "Отозвать ключей: {count}",
  "users.staleWorking": "Отзываем…",
  "users.staleDone": "Отозвано ключей: {ok}",
  "users.staleDonePartial": "Отозвано: {ok}, не удалось: {failed}",
  "users.internalName": "Служебное имя",
  "users.internalNameTitle": "Служебное имя ключа",
  "users.internalNameDesc":
    "Заметка для администраторов: кому ключ выдан на самом деле, что он заменил, зачем существует.",
  "users.internalNamePrivateTitle": "Видно только администраторам",
  "users.internalNamePrivate":
    "Обычный пользователь служебное имя не получает — ни в панели, ни в ответе сервера, даже на своём собственном ключе. В конфигурацию оно тоже не попадает. Поэтому здесь можно написать настоящее имя человека. Администратор видит служебное имя на своих ключах и в разделе «Пользователи».",
  "users.internalNameFailed": "Не удалось сохранить служебное имя",
  "users.internalNameFor": "Ключ",
  "users.internalNamePlaceholder": "Кочкина, взамен ключа от 04.09",
  "users.internalNameHint": "Короткая заметка: кому и зачем этот ключ.",
  "users.internalNameCapped": "Больше {max} символов не поместится.",
  "users.internalNameClear": "Очистить",
  "users.internalNameEdit": "Изменить служебное имя",
  "users.internalNameAdd": "Добавить служебное имя",
  "users.newUser": "Новый пользователь",
  "users.newUserDesc":
    "Пользователь входит по своему e-mail через Cloudflare Access.",
  "users.email": "E-mail",
  "users.emailPlaceholder": "ivan@company.ru",
  "users.nameOptional": "Имя (необязательно)",
  "users.namePlaceholder": "Иван Петров",
  "users.role": "Роль",
  "users.roleHint": "Администратор видит эту панель и управляет всеми ключами.",
  "users.limitTitle": "Серверы и лимиты ключей",
  "users.limitDesc": "{email} — доступные серверы и лимит ключей на каждом",
  "users.limitMode": "Режим лимита",
  "users.limitModeHint":
    "Как считать лимит для этого пользователя: на каждом сервере отдельно или одним числом на все серверы. Пусто — как в глобальной политике.",
  "users.limitModeInherit": "Как в глобальной политике ({mode})",
  "users.limitModePerNode": "На каждом сервере",
  "users.limitModeGlobal": "Общий на все серверы",
  "users.limitLabel": "Лимит по умолчанию на каждом сервере",
  "users.limitLabelHint": "Пусто — глобальный лимит ({value}).",
  "users.limitLabelGlobal": "Общий лимит ключей",
  "users.limitLabelGlobalHint":
    "Пусто — глобальный лимит ({value}). Считается суммарно по всем серверам.",
  // S3: per-server numbers stay in the DB while the pool is in charge.
  "users.limitPerNodeDormant":
    "Пока лимит общий, лимиты по серверам не действуют. Они сохраняются и вернутся при переключении обратно.",
  "users.limitAllNodes": "Доступны все серверы",
  "users.limitAllNodesHint":
    "Выключите, чтобы выбрать серверы именно для этого пользователя. Включено — действует глобальный список.",
  "users.limitGlobalNodes": "Глобально доступны: {nodes}",
  "users.limitNoneWord": "нет серверов",
  "users.limitPerNode": "Серверы",
  "users.limitPerNodeHint":
    "Галочка — сервер доступен пользователю. Число — лимит ключей на этом сервере; пусто — лимит по умолчанию.",
  "users.limitPerNodeAria": "Лимит ключей на сервере {node}",
  "users.limitColumnLimit": "Лимит",
  "users.limitNoNodesWarning":
    "Не выбран ни один сервер — пользователь не сможет создать ключ.",
  "users.policyTitle": "Индивидуальные политики",
  "users.policyDesc": "{email} — переопределяют глобальные настройки",
  "users.customProtocols": "Свой набор протоколов",
  "users.customProtocolsHint":
    "Иначе пользователь видит глобальный набор ({protocols}).",
  "users.nodesMovedHint":
    "Доступные серверы и лимиты по серверам настраиваются в «Серверы и лимиты ключей».",
  "users.savePolicies": "Сохранить политики",
  "users.keyForTitle": "Ключ для {email}",
  "users.keyForDesc": "Протокол выбирается автоматически: {protocol}",
  "users.nodeDisabledSuffix": " (выключена)",
  "users.routeHintAdmin":
    "Профиль вшивается в ключ. Для профиля «В обход Рунета» нужен активный список маршрутов.",
  "users.keyCreatedHint":
    "Ключ создаётся на сервере — устройство подключится сразу после импорта конфигурации.",
  "users.accessDomainsTitle": "Домены Cloudflare Access",
  "users.accessWhoTitle": "Кто может войти.",
  "users.accessWhoSummary":
    "Через Cloudflare войти могут: каждый активный пользователь панели (у него отдельное правило по своему адресу), любой адрес с доменов, указанных выше, и все, кого допускает правило, добавленное прямо в политике Cloudflare, — control-api никогда не читает эту политику и не знает про такие правила, их видит только синхронизация воркера, когда записывает изменения обратно. При прямом входе: активные пользователи панели, домены из этого же списка и домены из AUTH_ALLOWED_DOMAINS.",
  "users.accessDomainsPlaceholder": "company.tld или @company.tld",
  "users.accessDomainsHint":
    "Панель сохраняет эти домены в политике Access. Но сможет ли человек реально войти — по-прежнему решает провайдер идентификации.",
  "users.accessDomainsCount": "Домены в списке: {count}",
  "users.accessDomainsRemoveBtn": "Убрать",
  "users.accessDomainRemoveAria": "Удалить {value}",
  "users.accessDomainsDisabledTitle": "Cloudflare Access не настроен.",
  "users.accessDomainsDisabledSummary":
    "Пока не заданы Account ID, Application ID, Policy ID и API-токен, список ниже сохранится в панели, но не попадёт в политику Access — редактирование отключено.",
  "users.accessDomainsDisabledHint":
    "Настройте Cloudflare Access на странице «Политики», чтобы этот список заработал.",
  "users.accessDomainsDisabledLink": "Настроить на странице «Политики»",
  "users.accessDomainsBtn": "Домены Access",
  "users.accessDomainsDesc":
    "Домены, адреса на которых политика Cloudflare Access пускает к панели. Список хранится в панели, а синхронизация переносит его в политику.",
  "users.accessDomainsEmpty":
    "Пока ни одного домена. Через Cloudflare сейчас проходят только адреса активных пользователей панели и те, кого пускают правила, добавленные в Cloudflare вручную.",
  "users.accessDomainErrEmail":
    "Это адрес, а не домен. Добавьте его как пользователя — кнопка «Пользователь» рядом.",
  "users.accessDomainErrHostname":
    "Не похоже на доменное имя. Нужно минимум два уровня, например company.tld.",
  "users.accessDomainErrDuplicate": "Этот домен уже в списке.",
  "users.accessDomainErrGeneric": "Такой домен панель не примет.",
  "users.accessDomainRemoveTitle": "Убрать домен {value}?",
  "users.accessDomainRemoveWhat":
    "После сохранения панель удалит из политики Cloudflare Access правило «почта на домене {value}». Сохранение сразу просит синхронизацию выполниться, так что правило пропадёт на ближайшем запуске.",
  "users.accessDomainRemoveKeepsTitle": "Никого не отключит и ключи не отзовёт.",
  "users.accessDomainRemoveKeeps":
    "У каждого активного пользователя панели есть собственное правило по его адресу, и тот же самый запрос переписывает их все. Кто есть в панели и активен — вход не теряет, даже если адрес на этом домене.",
  "users.accessDomainRemoveCostTitle": "Кто потеряет вход.",
  "users.accessDomainRemoveCost":
    "Те, у кого адрес на {value} и нет активной учётной записи в панели: их пускало только это правило. Cloudflare остановит их до страницы входа, и учётная запись при первом входе больше не заведётся сама. Чтобы вернуть — добавьте домен обратно или заведите этих людей пользователями по адресам.",
  "users.accessDomainRemoveConfirm": "Убрать домен",

  // Admin nodes
  // Host metrics on the admin node card, and the three words a USER is shown
  // for one service check. The prefix is deliberate: `checks.state.*`, not
  // `nodes.state.*` - these words describe a check, and a key under `nodes.`
  // would invite the next person to reuse them for a node.
    "checks.resetHint":
    "Сбросить сохранённые результаты этой проверки. Ничего не теряется: результат и есть расписание, поэтому все ноды измерят её заново на ближайшем опросе.",
  "checks.resetDone":
    "Результаты сброшены — ноды измерят проверку заново на ближайшем опросе.",
  "nodes.checks.all": "Все проверки",
 "checks.scope":
    "Каждая проверка выполняется на всех нодах — ниже под ней видно, что ответила каждая. Отдельной проверки «для одной ноды» нет.",
  "nodes.checks.title": "Сервисы с этой ноды",
  "nodes.checks.none":
    "Эта нода ещё не отвечала по проверкам. Обычная причина — агент старее 1.1.5, он такого запроса не понимает.",
  "nodes.ipv6Stub.title": "IPv6 Reject (ULA)",
  "nodes.ipv6Stub.hint":
    "Выделенная ULA-подсеть и активный ICMPv6 Administratively Prohibited вместо тихого blackhole для AWG 3.1. Убирает зависания IPv6 на iOS/Android и .conf, не затрагивая десктопные vpn:// и не разрывая IPv4 при включении или выключении.",
  "nodes.ipv6Stub.toggleAria": "Переключить IPv6 Reject (ULA) на этой ноде",
  "nodes.ipv6Stub.enabledToast": "Включение IPv6 Reject (ULA) поставлено в очередь",
  "nodes.ipv6Stub.disabledToast": "Отключение IPv6 Reject (ULA) поставлено в очередь",
  "nodes.ipv6Stub.state.off": "Выкл",
  "nodes.ipv6Stub.state.pending": "Применяется…",
  "nodes.ipv6Stub.state.active": "Активно",
  "nodes.ipv6Stub.state.unsupported": "Не поддерживается",
  "nodes.ipv6Stub.state.error": "Ошибка",
  "nodes.ipv6Stub.reason.ipv6_forwarding_disabled":
    "Контейнер AWG 3.1 запущен без IPv6 forwarding sysctls (обновите compose.yaml на ноде)",
  "nodes.ipv6Stub.reason.agent_unsupported":
    "Агент ноды не поддерживает этот режим — обновите node-agent",
  "nodes.ipv6Stub.reason.awg3_unavailable":
    "Контейнер AWG 3.1 недоступен на этой ноде",
  "nodes.ipv6Stub.reason.stub_route_missing":
    "Маршрут prohibit 2000::/3 отсутствует в контейнере — переключите тумблер для повторного применения",
  "nodes.ipv6Stub.reason.stub_route_present":
    "Маршрут prohibit 2000::/3 ещё активен в контейнере — переключите тумблер для очистки",
 "checks.title": "Проверки сервисов",
  "checks.cliHint":
    "Набор правил открытый, поэтому проверки создаются и правятся из CLI: check-create, check-set. Здесь — включить, запустить, изменить период и посмотреть, что отвечают ноды.",
  "checks.empty": "Проверок пока нет.",
  "checks.everyLabel": "раз в",
  "checks.minutes": "мин",
  "checks.intervalAria": "Период проверки в минутах",
  "checks.intervalRange": "1–1440 мин",
  "checks.run": "Запустить",
  "checks.runQueued":
    "Проверка помечена как готовая к запуску: ноды выполнят её на ближайшем опросе.",
  "checks.noResults": "Результатов ещё нет.",
  "checks.deleteConfirm":
    "Удалить проверку «{name}» и все её результаты по нодам?",
  "checks.loadFailed": "Не удалось загрузить проверки",
  "checks.actionFailed": "Не удалось выполнить действие",
  "checks.state.works": "работает",
  "checks.state.unavailable": "недоступен",
  "checks.state.unknown": "неизвестно",
  "reachability.title": "Проверки из {label}",
  "reachability.titleNone": "Внешняя доступность",
  "reachability.direct": "Прямой путь",
  "reachability.directMode": "Проверять узел напрямую при активном мосте",
  "reachability.stealthMode": "Скрытный режим проверки",
  "reachability.bridges": "Мосты",
  "reachability.bridgeAgent": "Агент моста",
  "reachability.externalProbe": "Внешняя проверка",
  "reachability.routeObservation": "Подключения frpc по данным моста",
  "reachability.bridgeAlerts": "Оповещения о доступности",
  "reachability.bridgeSwitchAria": "Оповещения о доступности моста {name}",
  "reachability.scope":
    "Внешняя проба проверяет VPN через настоящий туннель. Для нод с активным мостом по умолчанию проверяется маршрут через мост.",
  "reachability.notConfigured":
    "Проба не настроена. Она регистрируется из CLI: probe-set (см. docs/REACHABILITY-PROBE.md).",
  "reachability.lastResult": "Последний результат: {time}",
  "reachability.stale": "молчит",
  "reachability.lastError": "Последняя ошибка ({time}): {error}",
  "reachability.runInFlight": "идёт прогон",
  "reachability.runRequested": "прогон запрошен",
  "reachability.probeDisabled": "проба выключена",
  "reachability.run": "Запустить сейчас",
  "reachability.runQueued":
    "Прогон запрошен: воркер передаст его пробе на ближайшем такте.",
  "reachability.actionFailed": "Не удалось выполнить действие",
  "reachability.loadFailed": "Не удалось загрузить результаты внешней проверки",
  "reachability.empty": "Нод пока нет.",
  "reachability.status.ok": "доступна",
  "reachability.status.failed": "недоступна",
  "reachability.status.error": "неизвестно",
  "reachability.status.none": "нет данных",
  "reachability.checkedAt": "Проверено: {time}",
  "reachability.failingSince": "Сбоит с {time}",
  "reachability.incident": "инцидент открыт",
  "reachability.nodeDisabled": "нода выключена",
  "reachability.endpointDisabled": "адрес выключен",
  "reachability.excluded": "не проверяется",
  "reachability.switchAria": "Проверять {name} из пробы",
  "reachability.endpointSwitchAria": "Проверять адрес {name} из пробы",
  "reachability.level.ok": "ок",
  "reachability.level.fail": "сбой",
  "reachability.level.none": "—",
  "reachability.download": "Загрузка по HTTPS",
  "reachability.egress": "выход {ip}",
  "reachability.keyState": "служебный ключ: {state}",
  "reachability.noProtocols": "Результатов по протоколам пока нет.",
  "nodes.metrics.title": "Метрики хоста",
  "nodes.metrics.never": "Нода ещё не отвечала — метрик нет.",
  "nodes.agentVersion": "Агент",
  "nodes.agentVersionHint":
    "Версия node-agent, которую нода сообщила при последнем опросе. Прочерк — нода ещё не опрошена или её агент старше 1.1.14 и версию не сообщает.",
  "nodes.egressDaemon": "Egress-демон",
  "nodes.egressDaemonHint":
    "Хостовый сервис amnezia-egressd управляется агентом по Unix-сокету и обновляется вместе с ним без разрыва туннелей.",
  "nodes.egressDaemonVersionMismatch":
    "Версия egressd не совпадает с версией агента — обновите агент ноды",
  "nodes.metrics.ram": "Память",
  "nodes.metrics.swap": "Swap",
  "nodes.metrics.disk": "Диск",
  "nodes.metrics.free": "свободно",
  "nodes.metrics.load": "Нагрузка / ядра",
  "nodes.metrics.cpu": "CPU",
  "nodes.metrics.cpuTotal": "CPU {value}%",
  "nodes.metrics.cpuCore": "ядро {index}: {value}%",
  "nodes.metrics.cpuIowait": "ожидание диска (iowait) {value}%",
  "nodes.metrics.cpuSteal": "отнято гипервизором (steal) {value}%",
  "nodes.metrics.cpuLoad": "load average {load}",
  "nodes.metrics.pids": "Задачи агента",
  "nodes.metrics.awg3": "AWG 3.1",
  "nodes.metrics.awg2": "AWG 2.0",
  "nodes.metrics.up": "поднят",
  "nodes.metrics.down": "не поднят",
  "nodes.metrics.agentLatency": "Ответ агента",
  "nodes.metrics.lastHandshake": "Последний handshake",
  "nodes.metrics.handshakeAgo": "{minutes} мин назад",
  "nodes.metrics.handshakeNever": "не было",
  "gpolicy.showNodeStatus": "Показывать состояние сервисов",
  "gpolicy.showNodeStatusHint":
    "Рядом с сервером пользователь видит название сервиса и одно из трёх слов: работает, недоступен, неизвестно. Ни адреса, ни подробностей.",
  "nodes.cap.peerLifecycle": "Ключи",
  "nodes.cap.telemetry": "Телеметрия",
  "nodes.cap.backup": "Бэкап",
  "nodes.enabled": "Нода включена",
  "nodes.disabled": "Нода отключена",
  "nodes.changeFailed": "Не удалось изменить",
  "nodes.deleteConfirm": "Удалить ноду «{name}»? Действие необратимо.",
  "nodes.deleted": "Нода удалена",
  "nodes.deleteFailed": "Не удалось удалить ноду",
  "nodes.deleteTitle": "Удаление ноды «{name}»",
  "nodes.deleteWithKeys":
    "Вместе с нодой будут безвозвратно удалены все выпущенные на ней ключи. Отменить это нельзя.",
  "nodes.deleteImpact":
    "Будет удалено ключей: {keys} — включая отозванные. Затронуто пользователей: {users}.",
  "nodes.deleteImpactStates": "Из них активных: {active}, остальных: {other}.",
  "nodes.deletePeersTitle": "Пиры на сервере продолжат работать",
  "nodes.deletePeersBody":
    "Панель удаляет ключи только из своей базы — обратиться к удаляемой ноде она уже не может. Конфигурации пиров останутся в контейнерах AmneziaWG на самом сервере: если сервер продолжает работать, эти конфигурации будут работать, пока сервер не выключат или не очистят вручную.",
  "nodes.deleteTypeName": "Введите внутреннее название ноды, чтобы подтвердить",
  "nodes.deleteTypeNameHint": "Ровно так: {name}",
  "nodes.deleteAction": "Удалить ноду",
  "nodes.deleteActionKeys": "Удалить ноду и ключи",
  "nodes.deleting": "Удаляем…",
  "nodes.deletedWithKeys":
    "Нода «{name}» удалена. Ключей удалено: {keys}, затронуто пользователей: {users}.",
  "nodes.titleHint":
    "Нода — это сервер с node-agent, на котором создаются VPN-ключи. Панель управляет ими через защищённый API.",
  "nodes.summary": "{total} серв. · {enabled} включено",
  "nodes.addNode": "Добавить ноду",
  "nodes.empty": "Нет ни одной ноды",
  "nodes.emptyHint":
    "Добавьте сервер с node-agent, чтобы начать выпускать ключи.",
  "nodes.commError": "Ошибка связи",
  "nodes.working": "В работе",
  "nodes.stopped": "Отключена",
  "nodes.toggleOff": "Отключить ноду",
  "nodes.toggleOn": "Включить ноду",
  "nodes.toggleOffTip": "Отключить приём новых ключей",
  "nodes.toggleOnTip": "Включить ноду",
  "nodes.protoActive": "Активен",
  "nodes.protoSupported": "Поддерживается, но выключен",
      "nodes.capacityChange": "Ёмкость",
    "nodes.capacityTip": "Сколько пиров принимает сама нода. Меняется на ноде, не только в панели.",
    "nodes.capacityTitle": "Ёмкость узла {{name}}",
    "nodes.capacityBody": "Нода перепишет свой .env и пересоздаст только агент. Туннели не рвутся, пиры не теряются.",
    "nodes.capacityPeers": "Пиров",
    "nodes.capacityRange": "От 1 до 500. Выше 500 — непроверенная конфигурация, её задают на ноде вручную.",
    "nodes.capacityNoDowntime": "Пересоздаётся только node-agent. AWG-контейнеры не трогаются, поэтому существующие подключения продолжают работать. Если агент не станет здоровым, нода сама вернёт прежнее значение.",
    "nodes.capacityLastFailure": "Прошлая попытка не удалась: {{message}}",
    "nodes.capacityConfirm": "Применить",
    "nodes.capacityBusy": "Отправляем…",
    "nodes.capacityQueued": "Изменение ёмкости для {{name}} запрошено",
    "nodes.capacityFailed": "Не удалось запросить изменение ёмкости",
"nodes.capacity": "Ёмкость",
  "nodes.traffic": "Трафик",
  "nodes.healthCheck": "Проверка:",
  "nodes.sync": "Синхрон.:",
  "nodes.reconcile": "Сверка",
  "nodes.agentUpdate": "Обновить агент",
  "nodes.agentUpdateTip": "Установить агент {version} (и связанный amnezia-egressd). Туннели не разрываются: AWG-контейнеры не трогаются",
  "nodes.agentUpdateUnresolved": "Панель пока не получила опубликованный образ агента",
  "nodes.agentUpdateTitle": "Обновить агент на «{name}»",
  "nodes.agentUpdateBody": "Нода скачает указанный образ и пересоздаст контейнер агента, а также обновит (или впервые поднимет) хостовый демон amnezia-egressd из того же релиза. Устанавливается ровно тот digest, который показан здесь.",
  "nodes.agentUpdateRunning": "Сейчас",
  "nodes.agentUpdateDaemon": "Egress-демон",
  "nodes.agentUpdateDaemonMissing": "недоступен (попытается подняться при обновлении)",
  "nodes.agentUpdateInstall": "Установить",
  "nodes.agentUpdateVersion": "Версия",
  "nodes.agentUpdateUnknown": "неизвестно",
  "nodes.agentUpdateNoDowntime": "Контейнеры AWG не трогаются, поэтому ни одно подключение не прервётся. Если новый агент или egressd не пройдёт health-check, нода откатит оба компонента на прежний релиз.",
  "nodes.agentUpdateConfirm": "Обновить",
  "nodes.agentUpdateBusy": "Отправляем…",
  "nodes.agentUpdateQueued": "Обновление агента на «{name}» запрошено",
  "nodes.agentUpdateFailed": "Не удалось запросить обновление",
  "nodes.agentUpdateLog": "Журнал обновления",
  "nodes.agentUpdateImage": "Образ",
  "nodes.agentUpdateNodeSaid": "Ответ ноды",
  "nodes.agentUpdateOutput": "Вывод",
  "nodes.agentUpdate.requested": "Обновление агента запрошено",
  "nodes.agentUpdate.running": "Агент обновляется",
  "nodes.agentUpdate.succeeded": "Агент обновлён",
  "nodes.agentUpdate.failed": "Обновление агента не удалось",
  "nodes.edit": "Изменить",
  "nodes.deleteAria": "Удалить ноду",
  "nodes.deleteTip": "Удалить ноду — ключей на ней нет",
  "nodes.deleteTipKeys": "Удалить ноду вместе со всеми её ключами ({keys})",
  "nodes.added": "Нода добавлена",
  "nodes.addFailed": "Не удалось добавить ноду",
  "nodes.createTitle": "Добавить VPN-ноду",
  "nodes.createDesc":
    "API-ключ сохраняется зашифрованным и больше не показывается.",
  "nodes.updated": "Нода обновлена",
  "nodes.updateFailed": "Не удалось обновить ноду",
  "nodes.editTitle": "Редактировать ноду",
  "nodes.editDesc": "Оставьте API-ключ пустым, чтобы сохранить текущий.",
  "nodes.enabledToggle": "Нода включена",
  "nodes.internalName": "Внутреннее название",
  "nodes.internalNameHint": "Видно только администраторам",
  "nodes.publicName": "Название для пользователей",
  "nodes.endpoints": "Адреса подключения",
  "nodes.addEndpoint": "Добавить IP",
  "nodes.endpointIpv4": "Публичный IPv4",
  "nodes.endpointNamePlaceholder": "Название адреса",
  "nodes.endpointPrimary": "Основной",
  "nodes.endpointDisabled": "Выключен",
  "nodes.editEndpoint": "Переименовать адрес {name}",
  "nodes.endpointToggleOff": "Выключить адрес {name}",
  "nodes.endpointToggleOn": "Включить адрес {name}",
  "nodes.endpointToggleOffTip": "Скрыть этот IP от пользователей и остановить выдачу ключей на него",
  "nodes.endpointToggleOnTip": "Разрешить этот IP для пользователей",
  "nodes.endpointLastEnabledHint": "Нельзя выключить единственный активный адрес ноды",
  "nodes.endpointProbeOk": "Проба: доступен",
  "nodes.endpointProbeBlocked": "Проба: недоступен",
  "nodes.endpointProbeUnknown": "Проба: нет данных",
  "nodes.publicNameHint":
    "Как пользователи видят этот сервер. Пусто — берётся внутреннее название.",
  "nodes.publicNamePlaceholder": "Напр. Нидерланды",
  "nodes.seenAs": "Пользователи видят: {name}",
  "nodes.publicAddress": "Публичный адрес",
  "nodes.publicAddressHint":
    "Адрес, к которому подключаются клиенты (SERVER_PUBLIC_HOST ноды). IP панель определяет сама; если определить не удалось, показывается последний известный.",
  "nodes.publicAddressUnknown": "Нода ещё не сообщила адрес",
  "nodes.publicAddressUnknownHint":
    "Node-agent на этой ноде не отдаёт publicHost — обновите его образ.",
  "nodes.publicIpResolvedAt": "IP определён {when}",
  "nodes.publicIpUnresolved": "IP не определён",
  "nodes.publicIpUnresolvedHint":
    "Панель не смогла разрешить это имя в IP при последнем опросе.",
  "nodes.agentAddr": "Адрес node-agent",
  "nodes.agentHint":
    "URL агента amnezia-api на сервере: прямой https://СЕРВЕР:ПОРТ либо http://host.docker.internal:4001 через SSH-туннель",
  "nodes.apiKeyRequired": "API-ключ (не менее 32 символов)",
  "nodes.apiKeyNew": "Новый API-ключ",
  "nodes.apiKeyNewHint": "Оставьте пустым, чтобы не менять текущий ключ",
  "nodes.protocols": "Протоколы ноды",
  "nodes.protocolsHint": "Какие протоколы нода предлагает пользователям",
  "nodes.peerLimit": "Лимит peer",

  // Admin policy
  "gpolicy.allowKeyCreation": "Создание ключей",
  "gpolicy.allowNodeSelection": "Выбор VPN-ноды",
  "gpolicy.useBridge": "Использовать мост для пользователей",
  "gpolicy.allowRouteProfileSelection": "Выбор профиля маршрутизации",
  "gpolicy.allowCustomRoutes": "Пользовательские маршруты",
  "gpolicy.allowConfigRedownload": "Повторная загрузка конфигураций",
  "gpolicy.allowQrDownload": "Отображение QR-кодов",
  "gpolicy.allowConfDownload": "Скачивание .conf файлов",
  "gpolicy.allowSelfRevoke": "Самостоятельный отзыв ключей",
  "gpolicy.autoPurgeOffboardedUsers": "Автоматическое удаление отключённых аккаунтов",
  "gpolicy.showPublicKey": "Показывать публичный ключ",
  "gpolicy.showLastUsed": "Показывать дату активности",
  "gpolicy.showTraffic": "Показывать объём трафика",
  "gpolicy.showNodeAddress": "Показывать адрес сервера",
  "gpolicy.showInstallReminder": "Напоминать про установку приложения",
  "gpolicy.showUpdateNotice": "Расписка перед выдачей ключа",
  "gpolicy.allowKeyCreationHint":
    "Пользователь может сам создавать новые ключи для своих устройств.",
  "gpolicy.allowNodeSelectionHint":
    "Пользователь может выбирать, на каком сервере (ноде) создать ключ.",
  "gpolicy.useBridgeHint":
    "Задаёт маршрут по умолчанию для адресов, которые следуют политике. Если включено, конфиги используют активный мост выбранной ноды.",
  "gpolicy.allowRouteProfileSelectionHint":
    "Пользователь может выбирать между профилями «Весь трафик» и «В обход Рунета».",
  "gpolicy.allowCustomRoutesHint":
    "Пользователь может добавлять свои домены и IP в список профиля.",
  "gpolicy.allowConfigRedownloadHint":
    "Пользователь может повторно скачать конфиг уже созданного ключа.",
  "gpolicy.allowQrDownloadHint":
    "Пользователь может получить QR-код для быстрого подключения.",
  "gpolicy.allowConfDownloadHint":
    "Пользователь может скачать .conf-файл ключа.",
  "gpolicy.allowSelfRevokeHint":
    "Пользователь может сам отзывать (удалять) свои ключи.",
  "gpolicy.autoPurgeOffboardedUsersHint":
    "Когда включено, панель сама безвозвратно удаляет отключённый аккаунт (и его отозванные ключи) по истечении срока хранения ниже. По умолчанию выключено: удаление аккаунта необратимо, поэтому панель должна не делать это сама, пока администратор явно не разрешит. Удалить аккаунт вручную можно в любой момент через CLI (offboarded-purge) независимо от этого переключателя.",
  "gpolicy.showPublicKeyHint":
    "Показывать публичный ключ устройства в карточке ключа.",
  "gpolicy.showLastUsedHint":
    "Показывать время последнего использования ключа.",
  "gpolicy.showTrafficHint":
    "Показывать объём трафика (получено/отдано) по ключу.",
  "gpolicy.showNodeAddressHint":
    "Пользователь видит адрес каждого доступного ему сервера (IP или домен) в списке серверов. По умолчанию выключено: адрес уже есть в его конфиге, но показывать его в панели — решение администратора.",
  "gpolicy.showInstallReminderHint":
    "После создания первого ключа обычный пользователь один раз видит окно: нужно установить AmneziaVPN или обновить его, иначе ключ не заработает. Администраторам не показывается. По умолчанию включено — выключайте, только если ваши пользователи ставят клиент как-то иначе.",
  "gpolicy.showUpdateNoticeHint":
    "Первые два раза, когда обычный пользователь берёт готовый ключ — QR, копирование, файл конфигурации, — панель показывает плакат про обновление приложения и просит расписаться. Потом перестаёт. Администраторам не показывается. По умолчанию включено: клиент постарше не читает ключ и молчит об этом.",
  "gpolicy.keyLimitMode": "Общий лимит на все серверы",
  "gpolicy.keyLimitModeHint":
    "Включено — лимит считается суммарно по всем серверам. Выключено — отдельно на каждом сервере. Лимиты по серверам при этом сохраняются, но не действуют. Отдельному пользователю режим можно задать в «Лимиты и серверы».",
  "policy.title": "Глобальная политика портала",
  "policy.keyLimit": "Лимит ключей на ноду",
  "policy.keyLimitHint":
    "Сколько ключей по умолчанию доступно пользователю на каждой ноде. Для отдельного человека лимит можно переопределить.",
  // The same number, relabelled: in global mode it is a pool, not a per-node cap.
  "policy.keyLimitGlobal": "Общий лимит ключей",
  "policy.keyLimitGlobalHint":
    "Сколько ключей суммарно на всех серверах доступно пользователю по умолчанию. Для отдельного человека лимит можно переопределить.",
  "policy.retention": "Срок хранения истории (дней)",
  "policy.retentionHint":
    "Сколько дней хранить посуточную статистику трафика; более старые записи удаляются.",
  "policy.cfAccountIdHint":
    "ID аккаунта Cloudflare (Zero Trust → Settings → General).",
  "policy.cfAppIdHint":
    "ID приложения Access, которое защищает вход в панель.",
  "policy.cfPolicyIdHint":
    "ID allow-политики, чей список email синхронизируется с активными пользователями панели.",
  "policy.cfTokenHint":
    "API-токен Cloudflare с правом Access: Apps and Policies — Edit. Хранится зашифрованным; показывается только заглушка, ввод заменяет токен.",
  "policy.defaultProtocols": "Протоколы по умолчанию",
  "policy.defaultProtocolsHint":
    "Какие протоколы предлагаются всем при создании ключа. Сейчас используется только AWG 3.1; AWG 2.0 можно включить обратно здесь, на конкретной ноде или для отдельного пользователя.",
  "policy.availableNodes": "Доступные ноды и адреса",
  "policy.availableNodesHint":
    "На каких серверах и IP-адресах пользователи могут создавать ключи. Отдельным пользователям можно назначить свой набор адресов в их лимитах.",
  "policy.nodeOrder": "Порядок серверов",
  "policy.nodeOrderHint":
    "Порядок, в котором пользователи видят серверы — на панели и при создании ключа. Рекомендуемые серверы всегда стоят наверху списка: отметьте нужный, и он сам поднимется в этот блок, остальные строки останутся как были. Снимете отметку — сервер опустится сразу под блоком рекомендуемых. Отметка не расширяет доступ: недоступный пользователю сервер он не увидит, даже если тот рекомендован.",
  "policy.recommendToggle": "Рекомендовать (поднимет сервер наверх)",
  "policy.recommendedSummary": "Рекомендуется первых: {count} из {total}",
  "policy.moveUp": "Выше",
  "policy.moveDown": "Ниже",
  "policy.dragHint":
    "Строки можно перетаскивать мышью; стрелками — с клавиатуры и на телефоне.",
  "policy.employeePerms": "Разрешения для сотрудников",
  "policy.telemetryDisplay": "Отображение телеметрии",
  "policy.accountDeletion": "Удаление отключённых аккаунтов",
  "policy.cfAccessHint":
    "Для двусторонней синхронизации пользователей с Access. API-токен хранится зашифрованным и не показывается — можно только заменить. См. docs/CLOUDFLARE-ACCESS.md.",
  "policy.cfAccessDomainsPointer":
    "Домены, которые допускает Access, настраиваются на странице «Пользователи».",
  "policy.cfToken": "API-токен (Access: Apps and Policies — Edit)",
  "policy.cfTokenSet": "•••••••••• — задан, введите новый чтобы заменить",
  "policy.cfTokenPlaceholder": "Вставьте токен",
  "policy.saveGlobal": "Сохранить глобальные политики",
  "common.saving": "Сохраняем…",

  // Admin audit
  "audit.subtitle": "История действий · {count} записей",
  "audit.searchPlaceholder": "Поиск по событию…",
  "audit.empty": "Журнал пуст",
  "audit.system": "Система",
  // Facets. The panel's own background work outnumbers people on a quiet day,
  // so "кто" comes first; "о чём" folds the two spellings of a target type.
  "audit.deletedUser": "удалён",
  "audit.scopeLabel": "Кто",
  "audit.scope.all": "Все",
  "audit.scope.people": "Люди",
  "audit.scope.system": "Система",
  "audit.categoryLabel": "О чём",
  "audit.cat.all": "Всё",
  "audit.cat.keys": "Ключи",
  "audit.cat.users": "Пользователи",
  "audit.cat.nodes": "Серверы",
  "audit.cat.policy": "Политика",
  "audit.cat.rules": "Правила",
  "audit.cat.access": "Доступ",
  "audit.cat.checks": "Проверки",
  "audit.cat.quota": "Квоты",
  "audit.cat.other": "Прочее",
  "audit.clearFilters": "Сбросить фильтры · показано {count}",
  "audit.verb.create": "добавил",
  "audit.verb.create-key": "создал ключ",
  "audit.verb.disable": "отключил",
  "audit.verb.enable": "включил",
  "audit.verb.revoke": "отозвал",
  "audit.verb.offboard": "отключил пользователя",
  "audit.verb.reinstate": "восстановил пользователя",
  "audit.verb.set-limit": "изменил лимит",
  "audit.verb.set-policy": "изменил политики",
  "audit.verb.set-role": "изменил роль",
  "audit.verb.reconcile": "синхронизировал",
  "audit.verb.update": "обновил",
  "audit.verb.activate": "активировал",
  "audit.verb.seed": "загрузил списки",
  "audit.verb.approve": "одобрил запрос",
  "audit.verb.reject": "отклонил запрос",
  "audit.res.users": "пользователя",
  "audit.res.keys": "ключ",
  "audit.res.nodes": "ноду",
  "audit.res.quota-requests": "запрос лимита",
  "audit.res.portal-policy": "глобальные политики",
  "audit.res.rules": "правила маршрутизации",
  "audit.exact.vpn_key.create_requested": "запросил создание ключа",
  "audit.exact.vpn_key.revoke_requested": "запросил отзыв ключа",
  "audit.exact.vpn_key.rotate_requested": "запросил перевыпуск ключа",
  "audit.exact.vpn_key.renamed": "переименовал ключ",
  "audit.exact.vpn_key.config_set": "изменил параметры ключа",
  "audit.exact.vpn_key.config_profile_refreshed": "обновил конфиг ключа",
  "audit.exact.vpn_key.private_config_viewed": "просмотрел приватный конфиг",
  "audit.exact.reachability.key_created": "создал служебный ключ проверки",
  "audit.exact.reachability.key_revoked": "отозвал служебный ключ проверки",
  "audit.exact.node.created": "добавил ноду",
  "audit.exact.node.updated": "обновил ноду",
  "audit.exact.node.deleted": "удалил ноду",
  "audit.exact.node.reconcile": "синхронизировал ноду",
  "audit.exact.quota_request.created": "создал запрос на лимит",
  "audit.exact.user.access_revoked": "деактивирован — доступ Cloudflare отозван",
  "audit.exact.access.sync_aborted":
    "синхронизация остановлена без отключений — превышен лимит",
  "audit.exact.user.deleted": "удалён (после отзыва ключей)",
  "audit.exact.admin.users.create": "добавил пользователя",
  "audit.exact.admin.users.create-key": "создал ключ пользователю",
  "audit.exact.admin.keys.purge": "удалил запись отозванного ключа",
  "audit.exact.admin.keys.set-internal-name": "изменил заметку ключа",
  "audit.exact.admin.portal-policy.update": "обновил глобальные политики",
  "audit.exact.admin.rules.activate": "активировал правила маршрутизации",
  "audit.exact.admin.rules.follow": "вернул автообновление правил",
  "audit.exact.admin.rules.refresh": "запустил проверку обновлений правил",
  "audit.exact.admin.rules.import": "импортировал правила маршрутизации",
  "audit.exact.admin.rules.notify": "объявил важное обновление правил",
  "audit.exact.admin.nodes.reconcile": "синхронизировал ноду",
  "audit.exact.admin.nodes.agent-update": "запросил обновление агента ноды",
  "audit.exact.node.agent-update.requested": "передал ноде запрос на обновление агента",
  "audit.serverFilter": "Сервер",
  "audit.allServers": "Все серверы",
  "audit.ownerLabel": "Владелец: {owner}",
  "audit.meta.owner": "Владелец",
  "audit.meta.user": "Пользователь",
  "audit.meta.server": "Сервер",
  "audit.meta.servers": "Серверы",
  "audit.meta.protocol": "Протокол",
  "audit.meta.profile": "Профиль",
  "audit.meta.device": "Устройство",
  "audit.meta.keysQueuedForRevoke": "Ключей к отзыву",
  "audit.meta.revokedKeys": "Отозвано ключей",
  "audit.meta.affectedKeys": "Затронуто ключей",
  "audit.meta.reissued": "Перевыпущен",
  "audit.meta.revision": "Ревизия",
  "audit.meta.version": "Версия",
  "audit.meta.pinned": "Закреплено",
  "audit.meta.hasNote": "С комментарием",
  "audit.meta.bridgeMode": "Мост",
  "audit.meta.fields": "Поля",
  "audit.meta.yes": "да",
  "audit.meta.no": "нет",
  "audit.target.vpn_key": "ключ",
  "audit.target.user": "пользователь",
  "audit.target.node": "нода",
  "audit.target.portal_policy": "политики",
  "audit.target.route_rule": "правила",
  "audit.target.rule_version": "правила",
  "audit.target.quota_request": "запрос",
  "audit.target.access_policy": "политика доступа",

  // Admin rules
  "rules.status.active": "Активно",
  "rules.status.superseded": "Заменено",
  "rules.status.quarantined": "Карантин",
  // No provider in this title: which feeds supply which profile is
  // per-deployment configuration (RULE_FEEDS). Each profile names its own
  // sources below.
  "rules.title": "Правила маршрутизации",
  "rules.autoUpdate":
    "Списки обновляются автоматически каждые 6 часов из настроенных источников (RULE_FEEDS).",
  "rules.colProfile": "Профиль",
  "rules.colVersion": "Версия",
  "rules.colSubnets": "Подсети / Домены",
  "rules.colStatus": "Статус",
  "rules.colPublished": "Опубликовано",
  "rules.cidrDomains": "CIDR: {cidr} · Доменов: {domains}",
  "rules.notActive": "Не активно",
  "rules.viewAria": "Просмотр правил",
  "rules.viewTitle": "Просмотр и сравнение",
  "rules.activate": "Активировать",
  "rules.empty": "Версии правил пока не загружены.",
  "rules.refresh": "Проверить обновления",
  "rules.refreshQueued": "В очереди…",
  "rules.refreshRunning": "Проверяем…",
  "rules.refreshUnchanged": "Проверено, изменений нет",
  "rules.refreshUpdated": "Загружена новая версия списков",
  "rules.refreshFailed": "Не удалось проверить обновления",
  "rules.refreshFailedWith": "Не удалось проверить обновления: {error}",
  "rules.refreshTimeout":
    "Проверка идёт дольше обычного — обновите страницу чуть позже",
  // Source attribution, per-profile grouping and the pin
  "rules.colSource": "Источник",
  "rules.colFetched": "Загружено",
  "rules.sourcesLabel": "Источники",
  "rules.sourcesNone": "источник не записан",
  "rules.versionCount": "Версий: {count}",
  "rules.autoPublish": "Новая версия публикуется автоматически",
  "rules.pinned": "Закреплено",
  "rules.pinnedNote":
    "Версия выбрана вручную. Списки продолжают загружаться, но новые версии не публикуются, пока закрепление не снято.",
  "rules.newerFetched":
    "Загружена более новая версия — она не опубликована, потому что активная версия закреплена.",
  "rules.follow": "Вернуть автообновление",
  "rules.followTitle":
    "Снять закрепление: следующая загруженная версия снова станет активной",
  "rules.activateTitle": "Сделать активной и закрепить за профилем",
  "rules.notify": "Важное обновление",
  "rules.notifyTitle":
    "Один раз показать пользователям этого профиля рекомендацию обновить ключ",
  "rules.notified": "Важное",
  "rules.notifiedAlready": "Важное обновление уже объявлено для этой версии",
  "rules.notifyDialogTitle": "Важное обновление для «{profile}»",
  "rules.notifyDialogDesc":
    "Пользователи активных ключей этого профиля (сейчас к обновлению: {count}) один раз увидят заметное предложение обновить ключ, пока не скопируют или не скачают новый конфиг.",
  "rules.notifyVersionLine": "Активная версия: {version}",
  "rules.notifyNoteLabel": "Что изменилось (необязательно)",
  "rules.notifyNotePlaceholder":
    "Например: добавили новый сервис и поправили доступ к сайту",
  "rules.notifyConfirm": "Показать пользователям",
  "rules.profileEmpty": "Для этого профиля версии ещё не загружались.",

  // Admin global routes
  "groutes.title": "Глобальные маршруты",
  "groutes.subtitle":
    "Общие дополнения и исключения по адресам поверх загруженных списков — применяются ко всем пользователям.",
  "groutes.hint":
    "Записи применяются при следующем экспорте конфигурации. Сначала убираются исключения, затем добавляются глобальные записи, и последними — собственные маршруты пользователя.",
  "groutes.count": "Записей: {count}",
  "groutes.expand": "Открыть",
  "groutes.collapse": "Свернуть",
  "groutes.unsaved": "Есть несохранённые изменения",
  "groutes.add": "Добавить маршруты",
  "groutes.addHint":
    "Дополнительные адреса и подсети, которые попадут в список выбранного профиля у каждого пользователя. Профиль принимает только адреса, не названия сайтов.",
  "groutes.exclude": "Исключить из загруженных списков",
  "groutes.excludeHint":
    "Адреса и подсети, которые убираются из списка до его выдачи. Если пользователь добавит ту же запись в свои маршруты, она вернётся — личные маршруты имеют приоритет.",
  "groutes.save": "Сохранить маршруты",

  // Rule preview dialog
  "rpd.loadFailed": "Не удалось загрузить",
  "rpd.compareFailed": "Не удалось сравнить версии",
  "rpd.title": "Правила: {profile}",
  "rpd.version": "Версия",
  "rpd.cidrBadge": "CIDR: {count}",
  "rpd.domainsBadge": "Домены: {count}",
  "rpd.compareActive": "Сравнить с активной версией",
  "rpd.showDiff": "Показать различия",
  "rpd.cidrTitle": "CIDR",
  "rpd.domains": "Домены",
  "rpd.subnetsCidr": "Подсети (CIDR)",

  // Admin config export dialog
  "acfg.title": "Экспорт конфигурации",
  "acfg.warning":
    "Просмотр чужих конфигураций фиксируется в журнале аудита с вашим идентификатором.",
  "acfg.confirmLabel": "Подтверждаю служебную необходимость экспорта",
  "acfg.fetchFailed": "Не удалось получить конфигурацию",
  "acfg.copied": "Скопировано",

  // Периоды фоновых задач (админ → политика)
  "periods.title": "Периодичность фоновых задач",
  "periods.hint":
    "Как часто панель обращается к серверам и обслуживает свои таблицы. Пустое поле — значение по умолчанию: его берёт воркер (из своего окружения, если там задана переменная, иначе встроенное). Заданное здесь число важнее обоих.",
  "periods.latency":
    "Перезапуск контейнеров не нужен, но и мгновенным изменение не будет: цикл сначала досиживает уже начатую паузу, поэтому новый период применяется со следующего цикла — то есть не позже, чем через один старый период.",
  "periods.placeholder": "по умолчанию {value} {unit}",
  "periods.range": "{min}–{max} {unit}",
  "periods.unitSec": "с",
  "periods.unitDays": "дн.",
  "periods.telemetryPollSec": "Опрос состояния серверов",
  "periods.telemetryPollSecHint":
    "Как часто панель опрашивает каждый сервер: состояние, нагрузка, список пиров и проверки сервисов, которым подошёл срок. Это не только запросы: активный ключ переустанавливает соединение примерно раз в две минуты, поэтому почти каждый опрос дописывает ему строку в историю пиров. Период опроса — это и есть скорость роста этой таблицы, а обслуживание базы загружает её целиком в память воркера. Отсюда минимум 30 секунд.",
  "periods.nodeMetricsSampleSec": "Запись истории метрик хоста",
  "periods.nodeMetricsSampleSecHint":
    "Как часто опрос сохраняет строку истории метрик хоста. Не может быть меньше периода опроса: строку пишет только опрос, поэтому меньшее значение не даст более подробной истории.",
  "periods.nodeMetricsRetentionDays": "Хранение истории метрик",
  "periods.nodeMetricsRetentionDaysHint":
    "Сколько дней хранятся строки истории метрик хоста. Одна строка на сервер за период выборки.",
  "periods.peerSampleSec": "Запись истории пиров",
  "periods.peerSampleSecHint":
    "Нижняя граница для пира, состояние которого не изменилось: пир с изменившимся состоянием записывается всегда. Одна строка на ключ, поэтому таблица растёт вместе с числом ключей, а не серверов. Как и история метрик, не может быть меньше периода опроса: строку пишет только опрос.",
  "periods.maintenanceIntervalSec": "Обслуживание базы",
  "periods.maintenanceIntervalSecHint":
    "Агрегация трафика и очистка старых строк. Каждый запуск целиком загружает историю пиров за окно хранения в память воркера, а она ограничена 160 МБ, поэтому дело не в процессоре: минимум — час, и это тот период, с которым задача работала всегда.",
  "periods.agentReleaseRefreshSec": "Проверка релиза node-agent",
  "periods.agentReleaseRefreshSecHint":
    "Как часто панель заново определяет образ node-agent, который она предлагает серверам. Каждый запуск — три запроса к ghcr.io: токен, список тегов и манифест выбранного тега.",
  "periods.ruleFetchIntervalSec": "Загрузка списков маршрутов",
  "periods.ruleFetchIntervalSecHint":
    "Как часто скачиваются внешние фиды маршрутов. Сами фиды обновляются в лучшем случае раз в сутки.",
  "periods.accessReconcileSec": "Сверка Cloudflare Access",
  "periods.accessReconcileSecHint":
    "Таймер полной сверки списка доступа с Cloudflare. Изменение пользователя в панели и так запускает сверку сразу, поэтому частый таймер добавляет только запросы к API.",
  "periods.offboardedUserRetentionDays": "Хранение отключённых аккаунтов",
  "periods.offboardedUserRetentionDaysHint":
    "Сколько дней отключённый аккаунт хранится, прежде чем будет удалён безвозвратно вместе с отозванными ключами. Отсчёт идёт с момента отключения. Аккаунт без этой отметки (отключённый до появления настройки) не удаляется никогда, независимо от окна.",
  "periods.completedJobRetentionDays": "Хранение завершённых задач",
  "periods.completedJobRetentionDaysHint":
    "Сколько дней хранится завершённая запись в очереди задач, прежде чем будет удалена. Задачи со статусом «ошибка», «ожидание» или «в обработке» это окно не трогает, как и служебные строки rules.refresh и access.sync.",

  // Bridges
  "nodes.section":
    "Ноды",
  "bridge.title":
    "Мосты",
  "bridge.summary":
    "{total} всего · {online} на связи",
  "bridge.routeUnknown":
    "Данные недоступны",
  "bridge.add":
    "Добавить мост",
  "bridge.addDesc":
    "Зарегистрируйте хост моста по публичному IPv4. Команды установки появятся на его карточке.",
  "bridge.added":
    "Мост добавлен",
  "bridge.empty":
    "Мостов пока нет",
  "bridge.emptyHint":
    "Добавьте мост, чтобы направить ноду через публичный хост.",
  "bridge.loadFailed":
    "Не удалось загрузить данные мостов",
  "bridge.loading":
    "Загружаем…",
  "bridge.rename":
    "Переименовать",
  "bridge.renamed":
    "Мост переименован",
  "bridge.delete":
    "Удалить",
  "bridge.deleted":
    "Мост удалён",
  "bridge.deleteTitle":
    "Удалить мост «{name}»?",
  "bridge.deleteDesc":
    "Регистрация будет удалена. Мост с маршрутами удалить нельзя: сначала освободите их.",
  "bridge.publicIpv4":
    "Публичный IPv4",
  "bridge.panelDnsIpv4":
    "IP для DNS панели",
  "bridge.panelDnsIpv4Hint":
    "Укажите этот IPv4 в A-записи домена панели после настройки проброса HTTPS на мосту.",
  "bridge.panelDns.state.active":
    "DNS активен",
  "bridge.panelDns.state.https_unreachable":
    "HTTPS не отвечает",
  "bridge.panelDns.state.dns_mismatch":
    "DNS не на мосту",
  "bridge.panelDns.state.unconfigured":
    "DNS не активен",
  "bridge.panelDns.activeHint":
    "Домен {hostname} указывает на этот мост и открывает панель по HTTPS.",
  "bridge.panelDns.unreachableHint":
    "A-запись {hostname} указывает на этот мост, но HTTPS на порту 443 не отвечает.",
  "bridge.panelDns.mismatchHint":
    "A-запись домена {hostname} пока не указывает на IP этого моста.",
  "bridge.panelDnsHostname":
    "Домен панели на этом мосту (необязательно)",
  "bridge.panelDnsHostnamePlaceholder":
    "bridge.example.com",
  "bridge.panelDoor.modeLabel":
    "Режим проброса домена панели",
  "bridge.panelDoor.mode.direct":
    "Напрямую (мост -> панель:443)",
  "bridge.panelDoor.mode.tunnel":
    "Только через туннель (панель -> мост)",
  "bridge.panelDoor.mode.auto":
    "Авто (туннель + резерв напрямую)",
  "bridge.panelDoor.localPort":
    "Локальный loopback-порт на мосту",
  "bridge.panelDoor.setupTitle":
    "Обратный туннель для домена панели",
  "bridge.panelDoor.tunnelCmdLabel":
    "1. Запустите на хосте панели (создаст отдельный юнит panel-door-bridge)",
  "bridge.panelDoor.haproxySnippetLabel":
    "2. Обновите backend panel_host в /etc/haproxy/haproxy.cfg на мосту",
  "bridge.panelDoor.setupHint":
    "Панель сама открывает обратный SSH-туннель к loopback моста, поэтому домен панели работает даже при блокировке исходящего трафика с моста.",
  "bridge.advanced":
    "Дополнительные настройки",
  "bridge.controlPort":
    "Управляющий TCP-порт",
  "bridge.udpStart":
    "Начало UDP-пула",
  "bridge.udpEnd":
    "Конец UDP-пула",
  "bridge.udpRange":
    "UDP-пул",
  "bridge.routesFit":
    "В этот пул помещается маршрутов: {count} (по одному UDP-порту).",
  "bridge.ports":
    "Порты",
  "bridge.portsUsed":
    "занято {used} из {total} · свободно {free}",
  "bridge.metrics.freeMemory": "Свободная память",
  "bridge.metrics.unavailable": "Нет свежих метрик хоста",
  "bridge.metrics.trafficToday": "Трафик FRP сегодня",
  "bridge.metrics.trafficIn": "Входящий",
  "bridge.metrics.trafficOut": "Исходящий",
  "bridge.tls.unconfigured": "Проверка TLS моста не настроена",
  "bridge.tls.config": "Ошибка настроек проверки TLS моста",
  "bridge.tls.expired": "Срок сертификата TLS моста истёк",
  "bridge.tls.not_yet_valid": "Сертификат TLS моста ещё не вступил в силу",
  "bridge.tls.wrong_ip": "IP моста не совпадает с IP в сертификате TLS",
  "bridge.tls.untrusted": "Сертификат TLS моста не подтверждён доверенным CA",
  "bridge.tls.unreachable": "Порт TLS моста недоступен для проверки",
  "bridge.tls.handshake": "Не удалось установить проверенное TLS-соединение с мостом",
  "bridge.tls.expiresAt": "Сертификат TLS моста действителен до {date}",
  "bridge.tls.expiresSoon": "Срок сертификата истекает в течение 30 дней",
  "bridge.tls.mismatch": "Мост отдаёт сертификат с другим отпечатком, чем установленный",
  "bridge.status.ok":
    "На связи",
  "bridge.status.pending_enrollment":
    "Ожидает подключения",
  "bridge.status.down":
    "Недоступен",
  "bridge.status.stale":
    "Нет свежих данных",
  "bridge.status.identity_mismatch":
    "Не совпала идентичность",
  "bridge.status.unsupported":
    "Не поддерживается",
  "bridge.lastObserved":
    "Последний отчёт: {at}",
  "bridge.neverObserved":
    "Отчётов ещё не было",
  "bridge.routes":
    "Маршруты",
  "bridge.noRoutes":
    "Маршрутов нет",
  "bridge.routePolicy":
    "Настройка маршрута",
  "bridge.state.draft":
    "Черновик",
  "bridge.state.active":
    "Активен",
  "bridge.state.retiring":
    "Выводится",
  "bridge.mgmt.agent":
    "Агент моста",
  "bridge.mgmt.notEnrolled":
    "Не подключён: подключите агент командой bridge-enroll",
  "bridge.mgmt.frps":
    "frps",
  "bridge.mgmt.wytunnel":
    "WyTunnel",
  "bridge.mgmt.frpsReachable":
    "{version}, отвечает",
  "bridge.mgmt.frpsUnreachable":
    "агент не видит frps",
  "bridge.mgmt.frpsUnknown":
    "нет данных",
  "bridge.mgmt.lastPoll":
    "Последний опрос",
  "bridge.mgmt.lastOk":
    "Последний успешный опрос",
  "bridge.mgmt.problem":
    "Последняя проблема",
  "bridge.mgmt.never":
    "—",
  "bridge.upd.title": "Обновление агента",
  "bridge.upd.installed": "Установлено",
  "bridge.upd.offered": "Предлагается",
  "bridge.upd.none": "нет утверждённого образа",
  "bridge.upd.last": "Последнее обновление",
  "bridge.upd.never": "не запрашивалось",
  "bridge.upd.button": "Обновить агент",
  "bridge.upd.unsupported": "Установленный агент не сообщает update.v1: обновите его один раз вручную на хосте.",
  "bridge.upd.state.queued": "в очереди",
  "bridge.upd.state.sent": "отправлено агенту",
  "bridge.upd.state.acknowledged": "принято хостом",
  "bridge.upd.state.running": "выполняется",
  "bridge.upd.state.succeeded": "обновлено",
  "bridge.upd.state.rolled_back": "откат выполнен",
  "bridge.upd.state.rollback_failed": "откат не удался",
  "bridge.upd.state.failed": "не удалось",
  "bridge.upd.state.pickup_timeout": "истекло, не начато",
  "bridge.upd.contactLost": "Управление недоступно с {at}: это ожидаемо при замене агента, ждём результат хоста.",
  "bridge.upd.contactLostBeforePickup": "Управление недоступно с {at}, до подтверждения хостом. Неизвестно, начал ли хост обновление, поэтому запрос остаётся активным: проверьте агент и SSH-проброс. Он завершится, когда агент ответит.",
  "bridge.upd.pickupTimeout": "Агент подтвердил, что запрос истёк до того, как хост его начал, поэтому он не будет применён. Повтор не выполняется автоматически: проверьте на хосте моста systemctl status amnezia-bridge-agent-update.path и запросите обновление снова.",
  "bridge.upd.ackOverdue": "Подтверждение просрочено с {at}: агент отвечает, но хост не начал обновление. Запрос остаётся активным, пока агент не подтвердит, что он истёк; проверьте systemctl status amnezia-bridge-agent-update.path на хосте моста.",
  "bridge.upd.code": "Код",
  "bridge.upd.finished": "Завершено {at}",
  "bridge.upd.dialogTitle": "Обновить агент на мосту {name}",
  "bridge.upd.dialogDesc": "Заменяется только агент моста. frps и пробросы UDP продолжают работать. Обновление выполняет systemd-апдейтер на хосте моста: он сам проверит репозиторий и дайджест и откатит агент, если новый не пройдёт проверку.",
  "bridge.upd.loading": "Загружаем сведения об обновлении…",
  "bridge.upd.image": "Образ",
  "bridge.upd.alreadyOutstanding": "Обновление уже выполняется: повторный запрос вернёт его же.",
  "bridge.upd.noOffer": "Панель не предлагает образ: задайте BRIDGE_AGENT_IMAGE_REPOSITORY и дождитесь релиза bridge-agent.",
  "bridge.upd.confirm": "Запросить обновление",
  "bridge.upd.jobsDisabled": "Фоновые задачи мостов отключены (VPN_BRIDGE_JOBS_ENABLED): запрос обновления будет отклонён.",
  "bridge.upd.requested": "Обновление запрошено",
  "bridge.upd.replayed": "Это же обновление уже выполняется",
  "ov.bridgesTitle": "Мосты",
  "ov.bridgesActive": "активных маршрутов: {active}",
  "ov.bridgesAwgOk": "AWG работает: {count}",
  "ov.bridgesAwgFailed": "AWG не работает: {count}",
  "ov.bridgesAwgUnknown": "AWG: нет данных: {count}",
  "ov.bridgesNoActive": "активных маршрутов нет",
  "ov.bridgesOpen": "Открыть мосты",
  "bridge.hostSetup":
    "Установка на хосте моста",
  "bridge.hostSetupHint":
    "Выполняйте на хосте моста от root. Сначала пробный запуск. Утверждённого образа агента моста пока нет: без --agent-image <образ@sha256:…> (закреплённый по дайджесту) ставится только frps и скрипт завершается с кодом 60. Задайте BRIDGE_AGENT_IMAGE_REPOSITORY на панели и опубликуйте релиз bridge-agent, чтобы команда содержала образ.",
  "bridge.hostSetupHintImage":
    "Выполняйте на хосте моста от root. Сначала пробный запуск. Команда уже содержит утверждённый образ агента моста: {image}.",
  "bridge.dryRunCommand":
    "Пробный запуск",
  "bridge.checkTlsCommand": "Проверить TLS-сертификат моста",
  "bridge.installCommand":
    "Установка",
  "bridge.removeCommand":
    "Удаление",
  "bridge.copy":
    "Копировать",
  "bridge.copied":
    "Скопировано",
  "bridge.copyFailed":
    "Не удалось скопировать в буфер обмена",
  "bridge.nodeRoute":
    "Маршрут",
  "bridge.nodeRouteEdit":
    "Изменить маршрут",
  "bridge.direct":
    "Напрямую",
  "bridge.routesTitle":
    "Маршруты нод",
  "bridge.routesHint":
    "Выберите, как доступна нода: напрямую или через мост. Новый маршрут сначала готовится, настраивается на хостах, проверяется и только потом активируется.",
  "bridge.awg31Only":
    "Мост применяется только к настоящим конфигам AWG 3.1. Ключи AWG 2 и откат AWG 3-сервиса на 2.0 остаются прямыми.",
  "bridge.selectNode":
    "VPN-нода",
  "bridge.selectNodePlaceholder":
    "Выберите ноду",
  "bridge.pickNode":
    "Выберите ноду, чтобы увидеть её маршрут.",
  "bridge.current":
    "Текущий маршрут",
  "bridge.revision":
    "ревизия {revision}",
  "bridge.refresh":
    "Обновить",
  "bridge.useDirect":
    "Вернуть напрямую",
  "bridge.directHint":
    "Клиенты подключаются к ноде напрямую.",
  "bridge.eligibility":
    "Пригодность конфигов",
  "bridge.eligibilityHint":
    "Пробный прогон по сохранённым конфигам ноды. Маршрут можно активировать, только пока нет неподдерживаемых конфигов.",
  "bridge.elig.awg31":
    "Ключей AWG 3.1, которые пойдут через мост: {count}",
  "bridge.elig.awg20":
    "Ключей AWG 3 на откате 2.0 (остаются прямыми): {count}",
  "bridge.elig.awg2":
    "Ключей AWG 2 (остаются прямыми): {count}",
  "bridge.elig.unsupported":
    "Неподдерживаемых конфигов: {count}",
  "bridge.elig.unsupportedIds":
    "ID неподдерживаемых ключей: {ids}",
  "bridge.elig.blocked":
    "Активация будет отклонена, пока неподдерживаемые конфиги не отозваны или не обновлены.",
  "bridge.prepareTitle":
    "Подготовить маршрут через мост",
  "bridge.prepare":
    "Подготовить маршрут через мост",
  "bridge.noBridgesYet":
    "Сначала добавьте мост в разделе «Мосты».",
  "bridge.chooseBridge":
    "Мост",
  "bridge.chooseBridgePlaceholder":
    "Выберите мост",
  "bridge.freePorts":
    "свободно {free}",
  "bridge.prepareOptions":
    "Настройки порта",
  "bridge.portOverride":
    "UDP-порт (необязательно)",
  "bridge.portAuto":
    "Автоматически",
  "bridge.prepared":
    "Маршрут подготовлен",
  "bridge.preparedExisting":
    "Для этой пары уже есть маршрут, показываем его",
  "bridge.candidateRoute":
    "Новый маршрут",
  "bridge.retiringRoute":
    "Выводимый маршрут",
  "bridge.publicEntry":
    "Публичный вход",
  "bridge.localTarget":
    "Локальная цель",
  "bridge.registration":
    "Регистрация",
  "bridge.marker":
    "Маркер регистрации",
  "bridge.observedAt":
    "Замечено",
  "bridge.verification":
    "Проверка",
  "bridge.unknown":
    "Неизвестно",
  "bridge.obs.online":
    "На связи",
  "bridge.obs.offline":
    "Не зарегистрирован",
  "bridge.obs.unknown":
    "Неизвестно",
  "bridge.ver.none":
    "Не проверен",
  "bridge.ver.unknown":
    "Нет свежих данных",
  "bridge.awg.ok":
    "Работает",
  "bridge.awg.failed":
    "Не работает",
  "bridge.awg.unknown":
    "Нет свежих данных",
  "bridge.route.frpc":
    "frpc",
  "bridge.route.awg":
    "AWG-путь",
  "bridge.ver.valid":
    "Проверен",
  "bridge.ver.failed":
    "Не прошёл",
  "bridge.ver.expired":
    "Истекла, проверьте снова",
  "bridge.ver.marker_changed":
    "Нода переподключилась, проверьте снова",
  "bridge.method.probe":
    "пробник",
  "bridge.method.operator":
    "оператор",
  "bridge.nodeSetup":
    "Установка на хосте ноды (от root на VPN-ноде)",
  "bridge.nodeSetupCredentials":
    "Используйте install-frpc.sh из текущей версии панели. Поместите файлы token и ca.crt этого моста в каталог",
  "bridge.hostSetupFirst":
    "Установка на хосте моста (один раз на мост, от root на хосте моста)",
  "bridge.draftRegistrationRequired":
    "Установите или запустите frpc на VPN-ноде. Дайте мосту время увидеть регистрацию и обновите статус. После свежей регистрации можно проверить и активировать маршрут.",
  "bridge.draftRegistrationRequiredWytunnel":
    "Туннель WyTunnel ещё не подключён к мосту. Нажмите «Применить сейчас», чтобы запустить транспорт, или активируйте маршрут без проверки ниже.",
  "bridge.retiringRegistrationRequired":
    "Для обычной активации нужна свежая регистрация frpc. После удаления frpc на VPN-ноде обновите статус перед освобождением маршрута.",
  "bridge.retiringRegistrationRequiredWytunnel":
    "Туннель WyTunnel сейчас не подключён к мосту. Нажмите «Применить сейчас», чтобы запустить его, или активируйте маршрут без проверки ниже.",
  "bridge.refreshRegistration":
    "Обновить статус регистрации",
  "bridge.routeDetails":
    "Детали маршрута",
  "bridge.verificationTools":
    "Инструменты проверки",
  "bridge.verifyProbe":
    "Проверить пробником",
  "bridge.probe.queued":
    "Проверка пробником поставлена в очередь",
  "bridge.probe.pending":
    "Проверка пробником уже в очереди",
  "bridge.probe.running":
    "Проверка пробником выполняется",
  "bridge.testConfigNoKey":
    "Создайте свой ключ AWG 3.1 на этой ноде, чтобы скачать тестовый конфиг.",
  "bridge.testKey":
    "Тестовый ключ",
  "bridge.testDownload":
    "Скачать тестовый конфиг",
  "bridge.testKeyIsolationHint":
    "Используйте отдельный тестовый ключ или перед проверкой отключите другое подключение с этим ключом.",
  "bridge.testDownloaded":
    "Тестовый конфиг скачан, маркер регистрации сохранён",
  "bridge.testDownloadedNoMarker":
    "В тестовом конфиге нет маркера регистрации.",
  "bridge.testRegistrationChanged":
    "Скачанный конфиг относится к другой регистрации или был скачан без маркера. Скачайте его заново и повторите проверку или укажите маркер независимой проверки.",
  "bridge.operatorConfirm":
    "Соединение через этот маршрут проверено",
  "bridge.operatorConfirmHint":
    "Подтвердите, если через этот маршрут прошло AWG-рукопожатие и открылась веб-страница.",
  "bridge.operatorMarkerHint":
    "Если проверяли соединение отдельно, укажите маркер регистрации, которую проверили.",
  "bridge.operatorMarkerMismatch":
    "Укажите маркер текущей регистрации в инструментах проверки.",
  "bridge.confirmAndActivate":
    "Подтвердить и активировать",
  "bridge.activate":
    "Активировать",
  "bridge.activateWithoutChecks":
    "Активировать без проверки",
  "bridge.activated":
    "Маршрут активирован",
  "bridge.activatedUnverified":
    "Маршрут активирован (без проверки). Убедитесь, что трафик проходит через мост.",
  "bridge.activatedOffline":
    "Маршрут активирован без проверки — туннель на мосту сейчас не в сети. Трафик через мост пойдёт после восстановления соединения.",
  "bridge.activateUnverifiedWarning":
    "Маршрут онлайн, но не проверялся — активация сразу переключит на него новые и обновлённые ключи.",
  "bridge.activateOfflineWarning":
    "Туннель на мосту сейчас не в сети (или нет свежих данных). Вы можете активировать маршрут без проверки, но трафик через мост не пойдёт, пока туннель не подключится.",
  "bridge.activeOfflineWarning":
    "Туннель активного маршрута сейчас не в сети — подключения через этот мост не будут работать, пока туннель не подключится.",
  "bridge.switchedDirect":
    "Нода переведена на прямое подключение",
  "bridge.unchanged":
    "Менять нечего",
  "bridge.cancelDraft":
    "Отменить маршрут",
  "bridge.releaseRetiring":
    "Освободить маршрут",
  "bridge.releaseTitle":
    "Освободить этот маршрут?",
  "bridge.releaseDesc":
    "Порт моста {entry} освободится. Сначала выполните команду удаления на ноде, затем подтвердите.",
  "bridge.releaseConfirm":
    "Освободить",
  "bridge.released":
    "Маршрут освобождён",
  "bridge.err.generic":
    "Запрос не выполнен",
  "bridge.err.BRIDGE_POOL_EXHAUSTED":
    "На этом мосту не осталось свободных UDP-портов.",
  "bridge.err.BRIDGE_PORT_TAKEN":
    "Этот UDP-порт уже занят другим маршрутом.",
  "bridge.err.BRIDGE_WYPIE_PORT_TAKEN":
    "Этот транспортный UDP-порт WyPie уже занят другим маршрутом на ноде.",
  "bridge.err.BRIDGE_PORT_OUT_OF_RANGE":
    "Порт вне UDP-пула моста.",
  "bridge.err.BRIDGE_ROUTE_ACTIVE":
    "Маршрут активен: его нельзя менять или освобождать.",
  "bridge.err.BRIDGE_ROUTE_UNVERIFIED":
    "Маршрут не проверен для текущей регистрации. Проверьте его снова и активируйте.",
  "bridge.err.BRIDGE_OBSERVATION_STALE":
    "У моста нет свежего отчёта по этому маршруту. Убедитесь, что установка на ноде выполнена и мост на связи, затем обновите.",
  "bridge.err.BRIDGE_REVISION_CONFLICT":
    "Маршрут ноды изменили в другом месте. Страница обновлена: проверьте и повторите.",
  "bridge.err.BRIDGE_ROUTE_PAIR_CONFLICT":
    "У этой ноды и моста уже есть маршрут на другом порту.",
  "bridge.err.BRIDGE_HAS_ROUTES":
    "За мостом ещё числятся маршруты. Сначала освободите их.",
  "bridge.err.NODE_HAS_BRIDGE_ROUTES":
    "За нодой ещё числятся маршруты через мост. Сначала освободите их.",
  "bridge.err.BRIDGE_IPV4_CONFLICT":
    "Мост с таким IPv4 уже есть.",
  "bridge.err.BRIDGE_UNSUPPORTED_CAPABILITY":
    "Установленная версия агента моста не поддерживает эту операцию.",
  "bridge.err.BRIDGE_PROBE_UNAVAILABLE":
    "Внешний пробник не включён. При необходимости используйте тестовый конфиг для ручной проверки.",
  "bridge.err.BRIDGE_PROBE_CAPABILITY_MISSING":
    "Внешний пробник не поддерживает проверку маршрутов через мост. При необходимости используйте тестовый конфиг для ручной проверки.",
  "bridge.err.BRIDGE_MANAGEMENT_URL_NOT_ALLOWED":
    "Этот адрес управления не входит в разрешённые для панели.",
  "bridge.err.BRIDGE_IDENTITY_MISMATCH":
    "Агент отвечает от имени другого моста.",
  "bridge.err.BRIDGE_AGENT_UNAUTHORIZED":
    "Агент моста не принял ключ API.",
  "bridge.err.BRIDGE_AGENT_UNREACHABLE":
    "Агент моста не ответил по адресу управления.",
  "bridge.err.BRIDGE_UPDATE_IN_PROGRESS":
    "Для этого моста уже выполняется другое обновление агента.",
  "bridge.err.BRIDGE_UPDATE_NOT_ENROLLED":
    "Агент моста не подключён: сначала выполните bridge-enroll.",
  "bridge.err.BRIDGE_UPDATE_NOT_OFFERED":
    "Панель не предлагает этот образ. Обновите страницу.",
  "bridge.err.BRIDGE_TRANSPORT_UNSUPPORTED":
    "Агент моста не поддерживает удалённое управление транспортом (transport.v1). Обновите bridge-agent и infra/bridge на мосте.",
  "bridge.err.BRIDGE_TRANSPORT_FAILED":
    "Не удалось применить транспорт на хосте моста.",
  "bridge.err.NODE_TRANSPORT_UNSUPPORTED":
    "Агент ноды не поддерживает удалённое переключение транспорта. Обновите infra/node и установите unit amnezia-node-transport.path.",
  "bridge.err.NODE_TRANSPORT_FAILED":
    "Не удалось применить транспорт на хосте VPN-ноды.",
  "bridge.err.WYTUNNEL_VERSION_UNSUPPORTED":
    "Актуальная версия WyTunnel ниже v0.3.0 и не поддерживает режимы reverse/auto. Обновите релиз WyTunnel.",
  "bridge.err.WYPIE_VERSION_UNSUPPORTED":
    "Актуальная версия WyPie ниже v1.3.0 и не поддерживает режимы reverse/auto. Обновите релиз WyPie.",
  "bridge.err.BRIDGE_REVERSE_PORT_CONFLICT":
    "Указанный обратный порт транспорта зарезервирован или уже занят другим маршрутом на этом мосту.",
  "bridge.err.BRIDGE_PANEL_DOOR_PORT_CONFLICT":
    "Указанный локальный порт для домена панели конфликтует с зарезервированным портом моста.",
  "bridge.err.BRIDGE_JOBS_DISABLED":
    "Фоновые проверки мостов отключены в этой панели.",
  "bridge.err.BRIDGE_CONFIG_UNSUPPORTED":
    "Часть сохранённых конфигов нельзя перенести на мост. Отзовите или обновите их и повторите.",
  "bridge.err.BRIDGE_NOT_FOUND":
    "Моста больше нет.",
  "bridge.err.BRIDGE_ROUTE_NOT_FOUND":
    "Маршрута больше нет.",
  "bridge.err.BRIDGE_NODE_NOT_AWG31":
    "Эта нода не обслуживает AWG 3.1, мост для неё недоступен.",
  "bridge.err.BRIDGE_KEY_NOT_AWG3":
    "Через мост можно направлять только ключи AWG 3.1.",
  "bridge.err.BRIDGE_ROUTE_WRONG_NODE":
    "Выбранный маршрут моста принадлежит другой ноде.",
  "bridge.err.BRIDGE_TEST_KEY_WRONG_NODE":
    "Этот ключ принадлежит другой ноде.",
  "bridge.err.BRIDGE_TEST_KEY_UNSUITABLE":
    "Тестовый ключ должен быть активным ключом AWG 3.1.",
  "bridge.err.BRIDGE_CHECK_PENDING":
    "Проверка пробником для прежней регистрации ещё идёт. Повторите, когда она завершится.",
  "bridge.err.CONFIRMATION_REQUIRED":
    "Нужно подтверждение.",
  "bridge.serverListHint":
    "Настройте мост для ноды, затем выберите, какие IP будут использовать его при выдаче конфигов.",
  "bridge.addressMode": "Маршрут IP-адреса",
  "bridge.addressInherit": "По политике",
  "bridge.addressDirect": "Напрямую",
  "bridge.addressViaBridge": "Через мост",
  "bridge.addressNoActiveRoute": "У ноды нет активного моста. Сейчас используется прямое подключение.",
  "bridge.addressModeSaved": "Маршрут IP-адреса сохранён.",
  "bridge.noNodes": "VPN-серверы пока не добавлены.",
  "bridge.expandDetails": "Настройка маршрута",
  "bridge.collapseDetails": "Скрыть настройку",
  "bridge.dropdownDirect": "Напрямую (Direct)",
  "bridge.dropdownBridgeActive": "{name} · :{port} (активен)",
  "bridge.dropdownBridgeReady": "{name} · :{port} (готов)",
  "bridge.dropdownBridgeDraft": "{name} · :{port} (черновик)",
  "bridge.dropdownBridgeRetiring": "{name} · :{port} (выводится)",
  "bridge.dropdownBridgePrepare": "{name} · подготовить (свободно {free})",
  "bridge.needsVerifyHint":
    "Маршрут не в сети на мосту — раскройте детали ниже: нажмите «Применить сейчас» или «Активировать без проверки», если хотите переключить принудительно.",
  "keyBridge.badgeDirectPinned": "Напрямую",
  "keyBridge.pendingSuffix": "ждёт конфига",
  "keyBridge.tipPendingDirect":
    "Мост {name} ({entry}) назначен, но устройство пока подключается напрямую со старым конфигом. Мост заработает после нового скачивания или «Обновить конфиг» и импорта",
  "keyBridge.tipPendingNever": "Мост {name} ({entry}) назначен; подключений с этим ключом ещё не было",
  "keyBridge.tipConnectedUnassigned": "Устройство подключается через мост, хотя ключу он больше не назначен (старый маршрут ещё работает)",
  "keyBridge.badgeUserEnabled": "Мост",
  "keyBridge.tipKey": "Через мост {name} ({entry}) · закреплено за ключом",
  "keyBridge.tipPolicy": "Через мост {name} ({entry}) · по настройкам маршрутизации",
  "keyBridge.tipDirectPinned":
    "Закреплено напрямую (в обход политики моста пользователя)",
  "keyBridge.label": "Маршрут через мост",
  "keyBridge.hint":
    "Только для администраторов. Позволяет явно отправить ключ через конкретный мост или напрямую, независимо от политики пользователя.",
  "keyBridge.inherit": "По настройкам маршрутизации",
  "keyBridge.direct": "Напрямую (без моста)",
  "keyBridge.route": "Через мост",
  "keyBridge.selectBridge": "Мост",
  "keyBridge.selectBridgePlaceholder": "Выберите мост",
  "keyBridge.noRoutesOnNode":
    "Для этой ноды пока нет подготовленных маршрутов через мосты.",
  "keyBridge.routeActive": "активен",
  "keyBridge.routeDraft": "черновик",
  "keyBridge.routeRetiring": "выводится",
  "policy.permissionsCardTitle": "Права, отображение и интеграции",

  // Multi-exit & Topology (Level B)
  "keyCard.egressTooltipTitle": "Исходящий маршрут (Egress)",
  "keyCard.egressIp": "Выход: {ip}",
  "keyCard.egressDns": "DNS: {primary}",
  "keyCard.egressDnsPair": "DNS: {primary}, {secondary}",
  "keyCard.egressMode": "Режим: {mode}",
  "egress.mode.masquerade": "Один выход (masquerade)",
  "egress.mode.routed": "Мульти-выход (routed)",
  "egress.modeState.idle": "активен",
  "egress.modeState.switching": "переключение…",
  "egress.modeState.failed": "ошибка переключения",
  "egress.daemon.unavailable": "демон недоступен",
  "egress.daemon.masquerade_ready": "egressd готов",
  "egress.daemon.routed_active": "egressd работает",
  "egress.daemon.conflict": "расхождение режима",
  "egress.daemon.degraded": "есть проблемы на выходах",
  "egress.hostState.active": "активен",
  "egress.hostState.pending": "ожидает",
  "egress.hostState.missing_ip": "IP не найден на хосте",
  "egress.hostState.gateway_error": "ошибка шлюза",
  "egress.hostState.daemon_offline": "демон не отвечает",
  "egress.hostState.disabled": "выключен",
  "egress.manage": "Топология и выходы",
  "egress.summaryMasquerade": "Маскарад · {ip}",
  "egress.summaryRouted": "Routed · выходов: {active}/{total}",
  "egress.driftBadge": "Расхождение режима",
  "egress.dialogTitle": "Топология Entry → Exit · {name}",
  "egress.dialogDesc": "Настройка входных адресов (Entry), выходных IP (Exit), DNS и режима маршрутизации ноды.",
  "egress.sectionMode": "Режим выхода (Egress)",
  "egress.modeSummaryRouted": "Каждый вариант сервера может выходить в интернет через свой Exit IP с отдельным DNS и фильтрами.",
  "egress.modeSummaryMasquerade": "Обычный режим: весь трафик клиентов выходит через один основной IP сервера (NAT контейнера). Переключите в routed, чтобы раздавать разные Exit IP.",
  "egress.modeExplainHint": "Маскарад (masquerade) — обычный режим: весь трафик VPN-клиентов выходит в интернет через один основной IP сервера (NAT внутри контейнера AWG). Маршрутизация (routed) — продвинутый режим через amnezia-egressd на хосте: трафик каждого варианта/пользователя можно направлять через свой выделенный Exit IP, применять фильтры (SMTP/RFC1918) и per-exit DNS.",
  "egress.driftAlert": "БД ожидает режим «{db}», но на сервере запущен «{host}». Синхронизация не отключает рабочий трафик; приведите режим к единому виду.",
  "egress.adoptHost": "Принять режим хоста",
  "egress.switchToRouted": "Включить мульти-выход (routed)",
  "egress.switchToMasquerade": "Перейти на один выход (masquerade)",
  "egress.switchBlockedUnavailable": "Переключение недоступно: демон amnezia-egressd не отвечает. Обновите агент ноды; на старых нодах с кастомным compose.yaml убедитесь, что смонтирован /run/amnezia-egress (или запустите install-host-services.sh).",
  "egress.switchBlockedNoExits": "Чтобы включить routed, сначала добавьте и включите хотя бы один Exit IP.",
  "egress.switchBlockedSubnetConflict": "Обнаружен конфликт подсети туннеля 10.90.0.0/22 на хосте — переключение в routed заблокировано.",
  "egress.blockSmtp": "Блокировать исходящий SMTP (порт 25)",
  "egress.blockSmtpHint": "Включено по умолчанию для защиты выходного IP от спам-жалоб и бана у хостера. Почтовые клиенты (порты 465/587) и веб-почта продолжают работать.",
  "egress.isolatePrivate": "Изолировать локальные подсети (RFC1918)",
  "egress.isolatePrivateHint": "Блокирует доступ VPN-клиентов к внутренним/приватным сетям (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 100.64.0.0/10, 127.0.0.0/8), включая внутреннюю сеть VPS и облачный metadata-сервис. Включено по умолчанию.",
  "egress.filtersRoutedOnlyHint": "Фильтры применяются на хосте в режиме routed (в masquerade настройки сохраняются и вступят в силу при переключении в routed).",
  "egress.routingTable": "Таблица (200–219, авто)",
  "egress.routingTableHint": "Номер выделенной таблицы маршрутизации Linux (200–219) для policy routing этого выхода. Оставьте пустым для автоматического выбора.",
  "egress.invalidRoutingTable": "Номер таблицы маршрутизации должен быть целым числом от 200 до 219 (или пустым для авто).",
  "egress.savePolicy": "Сохранить фильтры",
  "egress.modeQueued": "Переключение режима поставлено в очередь",
  "egress.modeAdopted": "Режим хоста принят в панель",
  "egress.sectionExits": "Физические Exit IP",
  "egress.sectionExitsHint": "Внешние IPv4-адреса этого сервера, через которые трафик клиентов уходит в интернет в режиме routed (SNAT). Для каждого выхода можно задать свой DNS и таблицу маршрутизации.",
  "egress.detectedTitle": "Найдены на сетевых интерфейсах хоста",
  "egress.detectedGateway": "шлюз {gw}",
  "egress.detectedTable": "таблица {table}",
  "egress.quickAddExit": "Добавить как Exit",
  "egress.noExits": "Дополнительные Exit IP пока не добавлены.",
  "egress.defaultExitBadge": "по умолчанию",
  "egress.allowAsEntry": "Разрешён как Entry",
  "egress.allowAsEntryHint": "По умолчанию панель предупреждает, если Exit IP совпадает с Entry IP (чтобы вход и выход не связывались). Включите, если намеренно используете один IP сразу и на вход, и на выход.",
  "egress.verifyBtn": "Проверить",
  "egress.swapBtn": "Заменить IP",
  "egress.editBtn": "Настроить",
  "egress.deleteBtn": "Удалить",
  "egress.deleteConfirm": "Удалить Exit IP {ip}? Варианты, использующие этот выход, сначала нужно переназначить.",
  "egress.usedInRouteCannotDelete": "Сначала переназначьте варианты с этого выхода",
  "egress.verifyOk": "OK · видимый IP {ip} ({httpMs} мс), DNS {dnsMs} мс",
  "egress.verifyFail": "Ошибка: {detail}",
  "egress.addExitForm": "Добавить Exit IP вручную",
  "egress.editExitTitle": "Настройка выхода · {ip}",
  "egress.exitEnabled": "Выход включён",
  "egress.exitEnabledHint": "Выключенный выход не участвует в маршрутизации и не назначается новым вариантам.",
  "egress.fieldLabel": "Название / метка",
  "egress.fieldInterface": "Сетевой интерфейс",
  "egress.fieldGateway": "Шлюз (gateway)",
  "egress.fieldRoutingTable": "Таблица маршрутизации",
  "egress.fieldNewIpv4": "Новый Exit IPv4",
  "egress.dnsPresetsLabel": "Быстрый DNS:",
  "egress.advancedNetworkGroup": "Сетевые параметры (необязательно — пусто = автоопределение)",
  "egress.metaIface": "Интерфейс {value}",
  "egress.metaGw": "Шлюз {value}",
  "egress.metaTable": "Таблица {value}",
  "egress.subnetWarningShared": "Выход в той же подсети {cidr}, что и вход {entry} — трафик входа и выхода может быть связан (включите «Разрешён как Entry», если это намеренно).",
  "egress.subnetWarningSame24": "Выход в той же подсети /24, что и вход {entry} — трафик входа и выхода может быть связан (включите «Разрешён как Entry», если это намеренно).",
  "egress.ipv4": "IPv4 выхода",
  "egress.label": "Метка (напр. DE-Exit-2)",
  "egress.interfaceName": "Интерфейс (напр. eth0)",
  "egress.gatewayIpv4": "Шлюз (пусто — авто)",
  "egress.dnsPrimary": "Основной DNS",
  "egress.dnsSecondary": "Запасной DNS",
  "egress.amneziaDnsDnat": "Перенаправлять AmneziaDNS (172.29.172.254)",
  "egress.amneziaDnsDnatHint": "Перехватывает DNS-запросы клиентов к встроенному адресу AmneziaDNS (172.29.172.254:53) и отправляет их на основной DNS этого выхода через его Exit IP — старые конфиги работают без утечек DNS.",
  "egress.enforceDnsDnat": "Перехватывать весь DNS (:53)",
  "egress.enforceDnsDnatHint": "Перенаправляет любые внешние DNS-запросы клиентов на выбранный DNS выхода. Осторожно: переопределяет ручной DNS на устройстве.",
  "egress.addExitBtn": "Добавить Exit IP",
  "egress.swapTitle": "Горячая замена Exit IP ({ip})",
  "egress.swapHint": "Переносит привязку SNAT и сбрасывает conntrack без перевыпуска конфигов клиентов.",
  "egress.swapApply": "Выполнить замену",
  "egress.sectionVariants": "Варианты серверов (Entry → Exit)",
  "egress.sectionVariantsHint": "Вариант сервера — это пара «Вход (Entry IP, куда подключается клиент) → Выход (Exit IP, который видят сайты)». Один и тот же Entry может иметь несколько вариантов с разными Exit IP.",
  "egress.addVariantTitle": "Добавить адрес или вариант выхода",
  "egress.entryIpv4": "Entry IPv4",
  "egress.entryName": "Название локации (Entry)",
  "egress.customName": "Своё имя (необязательно)",
  "egress.exitSelect": "Выход (Exit IP)",
  "egress.exitDefaultOption": "По умолчанию ({ip})",
  "egress.addVariantBtn": "Добавить вариант",
  "egress.renameGroup": "Переименовать всю локацию",
  "egress.removeVariantConfirm": "Удалить вариант «{name}»?",
  "egress.txStat": "Исход.: {bytes}",
  "egress.hostIpsTitle": "IP-адреса хоста (Entry / Exit)",
  "egress.hostIpsTruncated": "Список неполный: у сервера больше IP-адресов, чем помещается в отчёт.",
  "egress.hostIpsHint": "Обнаружены на сетевых интерфейсах сервера. Подключайте в 1 клик как Entry, Exit или оба сразу.",
  "egress.hostIpRole.both": "Entry + Exit",
  "egress.hostIpRole.entry": "Только Entry",
  "egress.hostIpRole.exit": "Только Exit",
  "egress.hostIpRole.unassigned": "Не назначен",
  "egress.quickAddEntry": "Добавить как Entry",
  "egress.quickAddBoth": "Добавить как Entry + Exit",
  "egress.makeDefault": "Сделать по умолчанию",
  "egress.usedByVariants": "Используется: {names}",
  "egress.unusedExit": "Не используется вариантами",
  "egress.inlineExitLabel": "Выход",
  "egress.pickHostIp": "Быстрый выбор IP хоста",
  "egress.exitSwitched": "Exit IP для варианта переключён",

  // Overview Overhaul & Attention Shelf
  "ov.pulse.nodesOk": "Ноды: {healthy}/{total}",
  "ov.pulse.routedCount": "Multi-exit: {count}",
  "ov.pulse.exitsOk": "Выходы: {active}/{total}",
  "ov.pulse.preAlert": "До алерта: {count}",
  "ov.pulse.egressIssues": "Egress-проблемы: {count}",
  "ov.pulse.bridgesOk": "Мосты: {online}/{total}",
  "ov.pulse.probeIncidents": "Проба (сбои): {count}",
  "ov.pulse.serviceFailures": "Сбои проверок: {count}",
  "ov.pulse.peersOnline": "Онлайн: {online}/{keys}",
  "ov.pulse.quotaPending": "Заявки на квоту: {count}",
  "ov.pulse.unknown": "Состояние неизвестно · нет данных мониторинга",
  "ov.pulse.allGood": "Флот в норме · инцидентов нет",
  "ov.attention.title": "Требуют внимания",
  "ov.attention.drift": "{node}: БД «{db}», хост «{host}»",
  "ov.attention.nodeError": "{node}: {error}",
  "ov.attention.egressState": "{node}: egress ({state})",
  "ov.attention.exitError": "{node} ({ip}): {state}",
  "ov.attention.probeIncident": "Проба недоступна: {node}",
  "ov.attention.serviceFail": "{node}: сбой проверки «{check}»",
  "ov.attention.quota": "Ожидают подтверждения заявки на лимит: {count}",
  "ov.attention.openNodes": "Открыть ноды",
  "ov.nodeCard.moreVariants": "+{count}",
  "ov.nodeCard.vitals": "Ресурсы",
  "ov.nodeCard.bridgeBadge": "Мост: {name}",
  "ov.nodeCard.onlinePeers": "онлайн: {count}",
  "ov.nodeCard.preAlertBadge": "{fails}/{threshold}",
  "ov.nodeCard.exitIssueBadge": "проблемы Exit: {count}",
  "ov.nodeCard.serviceFailBadge": "сбой: {name}",

  // Overview Fleet Topology Map
  "ov.map.title": "Топология флота",
  "ov.map.subtitle": "Маршруты трафика от панели через мосты и ноды до физических Exit IP",
  "ov.map.expand": "Развернуть карту",
  "ov.map.collapse": "Свернуть карту",
  "ov.map.colPanel": "Панель",
  "ov.map.colBridges": "Мосты",
  "ov.map.colNodes": "VPN-ноды",
  "ov.map.colEntries": "Варианты Entry",
  "ov.map.colExits": "Физические Exit IP",
  "ov.map.panelLabel": "Панель управления",
  "ov.map.direct": "Прямой",
  "ov.map.viaBridge": "Через {name}",
  "ov.map.openNode": "Открыть ноду",
  "ov.map.openBridges": "Открыть мосты",
  "ov.map.peersOnline": "{keys} ключ. · {online} онлайн",
  "ov.map.empty": "Нет добавленных серверов для отображения топологии",
  "ov.map.selectedPath": "Выбранный путь",
  "ov.map.clearSelection": "Сбросить выбор",
  "ov.map.clickHint": "Наведите для подсветки пути · нажмите для настройки",
  "ov.map.sharedExitTitle": "Общий Exit IP для {count} вариантов Entry",
  "ov.map.daemonShort.routed_active": "активен",
  "ov.map.daemonShort.masquerade_ready": "маскарад",
  "ov.map.daemonShort.degraded": "сбой",
  "ov.map.daemonShort.conflict": "конфликт",
  "ov.map.daemonShort.unavailable": "офлайн",

  // Diagnostics & Reachability Egress
  "nodes.diag.healthy": "Исправных нод: {ok}/{total}",
  "nodes.diag.errors": "Ошибки/выкл: {count}",
  "nodes.diag.incidents": "Инциденты пробы: {count}",
  "nodes.diag.preAlert": "До алерта (1+ сбой): {count}",
  "nodes.diag.egressIssues": "Проблемы Egress: {count}",
  "nodes.bridgeDirectBtn": "Снять мост",
  "nodes.bridgeDirectConfirm": "Отключить мост для ноды «{name}» и переключить на прямое подключение?",
  "reachability.expectedEgress": "ожидался {ip}",
  "reachability.observedEgress": "видимый {ip}",
  "reachability.egressMismatch": "неверный выход",
  "reachability.preAlert": "предупреждение: {count}",
  "checks.byExit": "По выходам (Routed):",
  "checks.nodeLevel": "Узел (общий):",

  // Users key reassign
  "users.reassignEndpoint": "Сменить выход (вариант)",
  "users.reassignTitle": "Сменить сервер / выход для ключа",
  "users.reassignDesc": "Выберите вариант на этой ноде для ключа «{label}».",
  "users.reassignHintSameEntry": "Если Entry IP и DNS не изменились, выход переключится на сервере мгновенно без перевыпуска конфига.",
  "users.reassignHintReimport": "При смене Entry IP или DNS пользователю потребуется заново скачать или обновить конфиг.",
  "users.reassignDone": "Вариант ключа обновлён",
  "users.reassignSubmit": "Применить вариант",

  // Audit Egress events
  "audit.exact.node.egress_created": "Добавлен Exit IP",
  "audit.exact.node.egress_updated": "Обновлён Exit IP",
  "audit.exact.node.egress_deleted": "Удалён Exit IP",
  "audit.exact.node.egress_swapped": "Выполнена замена Exit IP",
  "audit.exact.node.egress_mode_requested": "Запрошено переключение режима Egress",
  "audit.exact.node.egress_mode_adopted": "Принят режим Egress с хоста",
  "audit.exact.admin.keys.endpoint_reassigned": "Ключ перенесён на другой вариант",
  "audit.meta.mode": "Режим",
  "audit.meta.previousMode": "Был режим",
  "audit.meta.egressIpId": "Exit IP",
  "audit.meta.fromEndpointId": "Прежний вариант",
  "audit.meta.toEndpointId": "Новый вариант",
  "audit.meta.ipv4": "IPv4",
  "audit.meta.fromIpv4": "Старый IPv4",
  "audit.meta.toIpv4": "Новый IPv4",

  // Bridge WyTunnel & optional FRP
  "bridge.transport.label": "Транспорт",
  "bridge.transport.frp_tcp": "FRP (TCP)",
  "bridge.transport.wytunnel": "WyTunnel (FakeTCP)",
  "bridge.transport.wypie": "WyPie",
  "bridge.transport.wypieDesc":
    "Приватный многонесущий протокол WyPie (UDP Datagram, ESP, TCP2, Synapse, не-443 и оверлейные каналы).",
  "bridge.route.wypie": "WyPie",
  "bridge.wypie.section.core": "Базовые параметры и режим",
  "bridge.wypie.section.non443": "Не-443 и шифрованные каналы",
  "bridge.wypie.section.overlay": "Оверлеи (CDN WS / TURN) и IPv6 AnyIP",
  "bridge.wypie.section.stealth": "Маскировка и криптография",
  "bridge.wypie.datagramAlwaysOn": "Datagram включён всегда",
  "bridge.wypie.enableEsp": "Включить RawEsp (proto 50)",
  "bridge.wypie.enableTcp2": "Включить StatefulTcpV2 (TCP raw + cBPF)",
  "bridge.wypie.tcp2PortStart": "TCP2 порт (от)",
  "bridge.wypie.tcp2PortEnd": "TCP2 порт (до)",
  "bridge.wypie.tcp2Mode": "Режим TCP2",
  "bridge.wypie.tcp2Mode.stateful": "Stateful (по умолчанию)",
  "bridge.wypie.tcp2Mode.phantom": "Phantom",
  "bridge.wypie.tcp2Mode.half-chiral": "Half-chiral",
  "bridge.wypie.citadelSlots": "Слоты Citadel",
  "bridge.wypie.workhorseSlots": "Слоты Workhorse",
  "bridge.wypie.ratchetInterval": "Интервал DH-ротации (с)",
  "bridge.wypie.enableCanary": "SiegeLock Canary и Fail-Open SeedCoord",
  "bridge.wypie.connectMode": "Направление подключения (WyPie)",
  "bridge.wypie.mode.autoDesc":
    "Автоматически переключает инициатора на резервное направление и возвращается по DirProbe.",
  "bridge.wypie.autoFailbackHint":
    "Периодически проверяет основное направление через DirProbe и возвращает инициатора обратно.",
  "bridge.wypie.reversePort": "Обратный UDP-порт на мосту",
  "bridge.wypie.reversePortAuto": "Авто (= UDP-порт WyPie)",
  "bridge.wypie.activeDirection": "Направление",
  "bridge.wypie.direction.forward": "прямое (→)",
  "bridge.wypie.direction.reverse": "обратное (←)",
  "bridge.wypie.direction.none": "нет",
  "bridge.wypie.enableSynapse": "Включить Synapse (рукопожатие 64 Б)",
  "bridge.wypie.carrierListenerSide": "Сторона слушателя каналов",
  "bridge.wypie.carrierListenerSide.auto": "Авто (по направлению)",
  "bridge.wypie.carrierListenerSide.node": "Нода (exit)",
  "bridge.wypie.carrierListenerSide.bridge": "Мост (bridge)",
  "bridge.wypie.l35Protos": "L3.5 протоколы (CSV)",
  "bridge.wypie.l35QuickChips": "Быстрый выбор (v2.1):",
  "bridge.wypie.enableIcmpReply": "Включить ICMP Echo Reply",
  "bridge.wypie.enableStunMorph": "Включить STUN-морфинг",
  "bridge.wypie.tlsListen": "TLS listen (addr:port)",
  "bridge.wypie.tlsRemote": "TLS remote (addr:port)",
  "bridge.wypie.tlsDecoy": "TLS decoy (addr:port)",
  "bridge.wypie.tlsSni": "TLS SNI",
  "bridge.wypie.tlsPqClientHello": "TLS PQ ClientHello (имитация)",
  "bridge.wypie.tlsStreamQuantumBytes": "Квантование TLS-потока (байт, 0 = выкл.)",
  "bridge.wypie.quicBind": "QUIC bind (addr:port)",
  "bridge.wypie.quicRemote": "QUIC remote (addr:port)",
  "bridge.wypie.quicDecoy": "QUIC decoy (addr:port)",
  "bridge.wypie.altTlsListen": "Alt-TLS listen (addr:port)",
  "bridge.wypie.altTlsRemote": "Alt-TLS remote (addr:port)",
  "bridge.wypie.srtpBind": "DTLS-SRTP bind (addr:port)",
  "bridge.wypie.srtpRemote": "DTLS-SRTP remote (addr:port)",
  "bridge.wypie.sshListen": "SSH-2 listen (addr:port)",
  "bridge.wypie.sshRemote": "SSH-2 remote (addr:port)",
  "bridge.wypie.sshDecoy": "SSH-2 decoy (addr:port)",
  "bridge.wypie.cdnWsHeading": "CDN WebSocket",
  "bridge.wypie.cdnWsListen": "CDN WS listen (addr:port)",
  "bridge.wypie.cdnWsRemote": "CDN WS remote (addr:port)",
  "bridge.wypie.cdnWsHost": "CDN WS Host / SNI",
  "bridge.wypie.cdnWsPath": "CDN WS путь",
  "bridge.wypie.cdnWsTls": "CDN WS поверх TLS (WSS)",
  "bridge.wypie.cdnWsSpkiPin": "CDN WS SPKI-пин (SHA-256 hex/base64)",
  "bridge.wypie.turnHeading": "WebRTC TURN",
  "bridge.wypie.turnBind": "TURN bind (addr:port)",
  "bridge.wypie.turnRelay": "TURN relay (addr:port)",
  "bridge.wypie.turnChannel": "TURN канал (16384–32767)",
  "bridge.wypie.ipv6AnyipHeading": "IPv6 AnyIP",
  "bridge.wypie.bridgeIpv6AnyipPrefix": "Префикс IPv6 AnyIP моста (/48 или /64)",
  "bridge.wypie.nodeIpv6AnyipPrefix": "Префикс IPv6 AnyIP ноды (/48 или /64)",
  "bridge.wypie.bridgeIpv6AnyipAddr": "Адрес IPv6 AnyIP моста",
  "bridge.wypie.nodeIpv6AnyipAddr": "Адрес IPv6 AnyIP ноды",
  "bridge.wypie.ipv6AnyipZeroHeader": "IPv6 AnyIP Zero-Header (нужны оба префикса)",
  "bridge.wypie.chiralBipartiteAf": "Хиральное разделение AF (IPv4/IPv6)",
  "bridge.wypie.pqHybrid": "Постквантовый гибридный обмен ключами (PQ Hybrid)",
  "bridge.wypie.mirageMode": "Режим Mirage (фоновый трафик)",
  "bridge.wypie.mirageMode.off": "Выкл.",
  "bridge.wypie.mirageMode.citadel": "Citadel",
  "bridge.wypie.mirageMode.full": "Полный (Full)",
  "bridge.wypie.morphProfile": "Профиль морфинга пакетов",
  "bridge.wypie.morphProfile.auto": "Авто",
  "bridge.wypie.morphProfile.uniform": "Uniform",
  "bridge.wypie.morphProfile.srtp": "SRTP",
  "bridge.wypie.morphProfile.quic": "QUIC",
  "bridge.wypie.morphProfile.dns-edns0": "DNS EDNS0",
  "bridge.wypie.parasiteProfile": "Профиль имитации (Parasite)",
  "bridge.wypie.parasiteProfile.off": "Выкл.",
  "bridge.wypie.parasiteProfile.openssh-git": "OpenSSH / Git",
  "bridge.wypie.parasiteProfile.webrtc-720p": "WebRTC 720p",
  "bridge.wypie.parasiteProfile.dot-853": "DNS-over-TLS (853)",
  "bridge.wypie.adaptProbeSecs": "Интервал адаптивной пробы (5–3600 с)",
  "bridge.wypie.synapsePhase": "Synapse",
  "bridge.wypie.carrierMask": "Маска",
  "bridge.wypie.pathDecision": "Решение",
  "bridge.wypie.bidirectionalDirect": "Прямой двуст.",
  "bridge.wypie.halfOpen": "Half-open",
  "bridge.wypie.tlsRotations": "TLS ротаций",
  "bridge.wypie.quarantineTransitions": "Карантин",
  "bridge.wypie.activeCarriers": "Активные каналы",
  "bridge.wypie.activeMorphProfile": "Морфинг",
  "bridge.wypie.effectiveInnerMtu": "Внутренний MTU",
  "bridge.wypie.spoofedSrcDrops": "Отброшено (spoofed src)",
  "bridge.wypie.wsRxFrames": "WS RX кадров",
  "bridge.wypie.turnRxFrames": "TURN RX кадров",
  "bridge.wypie.validation.slots":
    "Слоты Citadel (1–8) + Workhorse (1–24) не должны превышать 20.",
  "bridge.wypie.validation.tcp2Ports":
    "Диапазон портов TCP2: 1 <= от <= 65500 и от <= до <= 65535.",
  "bridge.wypie.validation.ratchet":
    "Интервал DH-ротации должен быть в пределах 0–86400 с.",
  "bridge.wypie.validation.reversePort":
    "Обратный UDP-порт должен быть в пределах 1–65535.",
  "bridge.wypie.validation.cdnWsSpkiRequired":
    "При включённом CDN WS TLS обязательно укажите SPKI-пин (SHA-256).",
  "bridge.wypie.validation.cdnWsTlsRequired":
    "Для использования SPKI-пина включите CDN WS поверх TLS.",
  "bridge.wypie.validation.ipv6ZeroHeaderPrefixes":
    "IPv6 AnyIP Zero-Header требует оба префикса: моста и ноды.",
  "bridge.wypie.validation.turnChannelRange":
    "Канал TURN должен быть целым числом от 16384 до 32767.",
  "bridge.wypie.validation.tlsStreamQuantumRange":
    "Квантование TLS-потока должно быть 0 (выкл.) или от 65536 до 134217728 байт.",
  "bridge.wypie.validation.adaptProbeRange":
    "Интервал адаптивной пробы должен быть целым числом от 5 до 3600 с.",
  "bridge.wypie.validation.carrierPairRequired":
    "Для канала {carrier} нужно указать оба адреса (listen/bind и remote/relay).",
  "bridge.wypie.validation.l35InvalidProto": "Неизвестный протокол L3.5: {proto}.",
  "bridge.wypie.validation.synapseRequired":
    "Включите Synapse, чтобы использовать L3.5, ICMP, STUN, TLS, Alt-TLS, QUIC, SRTP, SSH, CDN WS или TURN.",
  "bridge.transport.defaultLabel": "Транспорт новых маршрутов",
  "bridge.transport.configure": "Транспорт",
  "bridge.transport.configureTip":
    "Настроить транспорт (WyTunnel или FRP TCP) и его параметры для этого маршрута",
  "bridge.transport.title": "Настройка транспорта маршрута",
  "bridge.transport.desc":
    "Выберите транспорт между мостом и нодой. WyTunnel использует FakeTCP с постоянным пулом туннелей и незаметной авто-ротацией; неактивный frpc на ноде можно отключить, чтобы он не тратил RAM и CPU.",
  "bridge.transport.saved": "Настройки транспорта сохранены",
  "bridge.transport.saveOnly": "Только сохранить",
  "bridge.transport.saveAndApply": "Сохранить и применить",
  "bridge.transport.applying": "Применение...",
  "bridge.transport.applied": "Транспорт {transport} перенял подключения ({ip})",
  "bridge.transport.applyFailed": "Не удалось применить транспорт",
  "bridge.transport.notConnected": "Транспорт применён, но туннель ещё не подключился. Проверьте состояние маршрута.",
  "bridge.transport.savedNotApplied": "Настройки сохранены, но не применены",
  "bridge.transport.rolledBack": "Подключение на мосте не поднялось — frpc автоматически возвращён.",
  "bridge.transport.applyNow": "Применить",
  "bridge.transport.applyNowTip":
    "Применить выбранный транспорт и перезапустить туннель на мосту и ноде",
  "bridge.transport.stopNow": "Выкл",
  "bridge.transport.stopNowTip":
    "Остановить транспортный туннель этого маршрута на мосту и ноде",
  "bridge.transport.stopConfirm": "Остановить туннель этого маршрута на ноде и мосте? Трафик через мост прекратится до повторного включения.",
  "bridge.transport.stopped": "Туннель маршрута остановлен на ноде и мосте",
  "bridge.transport.frpDesc": "Классический TCP-туннель через frpc/frps.",
  "bridge.transport.wytunnelDesc":
    "FakeTCP на Rust (~3 МБ RAM) с пулом туннелей, 0 ms failover и бесшовной авто-ротацией.",
  "bridge.wytunnel.poolSize": "Туннелей в пуле на ноду",
  "bridge.wytunnel.connectMode": "Направление подключения (FakeTCP)",
  "bridge.wytunnel.mode.forward": "Прямое (мост -> нода)",
  "bridge.wytunnel.mode.forwardDesc":
    "Мост сам открывает соединения к ноде. Классический режим по умолчанию.",
  "bridge.wytunnel.mode.reverse": "Обратное (нода -> мост)",
  "bridge.wytunnel.mode.reverseDesc":
    "Нода сама стучится к мосту. Пробивает блокировку исходящих с моста.",
  "bridge.wytunnel.mode.auto": "Авто (двусторонний пул)",
  "bridge.wytunnel.mode.autoDesc":
    "Сам переходит на резервное направление при сбое и плавно возвращается.",
  "bridge.wytunnel.autoPreferred": "Предпочтительное направление",
  "bridge.wytunnel.autoPreferredForward": "Прямое (мост -> нода)",
  "bridge.wytunnel.autoPreferredReverse": "Обратное (нода -> мост)",
  "bridge.wytunnel.autoFailoverDelay": "Задержка перехода на резерв (сек)",
  "bridge.wytunnel.autoFailoverDelayHint":
    "Сколько секунд пул ждёт перед добивкой потоков через резервное направление (5–300 сек).",
  "bridge.wytunnel.autoFailback": "Автоматический возврат на основное направление",
  "bridge.wytunnel.autoFailbackHint":
    "Периодически проверяет основное направление канареечным потоком (30 сек) и плавно переводит пул обратно.",
  "bridge.wytunnel.autoFailbackProbe": "Интервал пробы возврата (сек)",
  "bridge.wytunnel.reversePort": "Обратный TCP-порт на мосту",
  "bridge.wytunnel.reversePortAuto": "Авто (= TCP-порт WyTunnel)",
  "bridge.wytunnel.reserveDirectionBadge": "резерв",
  "bridge.wytunnel.reserveDirectionHint":
    "Авто-режим сейчас работает через резервное направление.",
  "bridge.wytunnel.failbacks": "Возвратов",
  "bridge.wytunnel.wireTransportSection": "Протоколы транспорта (TX / RX)",
  "bridge.wytunnel.wireTransportHint":
    "Выберите протокол отдельно на отправку (мост -> нода) и на приём (нода -> мост). ESP (proto 50) и L2TPv3 (proto 115) работают поверх IPv4 без TCP/UDP.",
  "bridge.wytunnel.txTransport": "Отправка (мост -> нода)",
  "bridge.wytunnel.rxTransport": "Приём (нода -> мост)",
  "bridge.wytunnel.wire.faketcp": "FakeTCP",
  "bridge.wytunnel.wire.esp": "ESP (IP 50)",
  "bridge.wytunnel.wire.l2tpv3": "L2TPv3 (IP 115)",
  "bridge.wytunnel.fallbackTx": "Резерв отправки (опционально)",
  "bridge.wytunnel.fallbackRx": "Резерв приёма (опционально)",
  "bridge.wytunnel.fallbackDelay": "Задержка фолбека (сек)",
  "bridge.wytunnel.fallbackFailback": "Автовозврат на основной протокол",
  "bridge.wytunnel.fallbackFailbackHint":
    "Периодически проверяет основной протокол и возвращает трафик при восстановлении.",
  "bridge.wytunnel.fallbackProbe": "Интервал пробы возврата (сек)",
  "bridge.wytunnel.cipher": "Защита пакетов (PSK)",
  "bridge.wytunnel.cipherAead": "ChaCha20-Poly1305 (AEAD + anti-replay)",
  "bridge.wytunnel.cipherNone": "Без шифрования (BLAKE2s MAC + anti-replay)",
  "bridge.wytunnel.cipherHint":
    "32-байтный PSK генерируется автоматически и хранится зашифрованным. Режим без шифрования снижает CPU, когда внутри уже идёт WireGuard/AWG.",
  "bridge.wytunnel.fallbackActiveBadge": "фолбек",
  "bridge.wytunnel.fallbackActiveHint": "Маршрут сейчас работает через резервный транспортный протокол.",
  "bridge.wytunnel.transportFailovers": "Переключений протокола",
  "bridge.wytunnel.transportFailbacks": "Возвратов протокола",
  "bridge.wytunnel.poolSizeHint":
    "Рекомендуется 10 туннелей на ноду. 0 — прямой режим (один поток по требованию).",
  "bridge.wytunnel.directMode": "Прямой (0)",
  "bridge.wytunnel.rotateInterval": "Авто-ротация туннелей",
  "bridge.wytunnel.rotateIntervalHint":
    "Самый старый туннель плавно заменяется новым, чтобы сессии не жили вечно, а пользователи не замечали переключения.",
  "bridge.wytunnel.rotateOff": "Выкл",
  "bridge.wytunnel.rotateDrain": "Окно дожигания (сек)",
  "bridge.wytunnel.keepalive": "Keepalive (сек)",
  "bridge.wytunnel.transportPort": "TCP-порт WyTunnel",
  "bridge.wytunnel.fec": "FEC (коррекция потерь)",
  "bridge.wytunnel.fecOff": "Выкл (рекомендуется при потерях < 0.2%)",
  "bridge.wytunnel.handshake": "Мимикрия рукопожатия",
  "bridge.wytunnel.handshakeNone": "Выкл",
  "bridge.wytunnel.handshakeTls": "TLS 1.3 ClientHello",
  "bridge.wytunnel.handshakeWs": "HTTP WebSocket Upgrade",
  "bridge.wytunnel.handshakeCustom": "Свой пакет (Base64)",
  "bridge.wytunnel.handshakeSni": "SNI (необязательно)",
  "bridge.wytunnel.handshakeSniHint":
    "Оставьте пустым (без SNI, валидно по RFC 6066) или укажите собственный нейтральный поддомен. Не подставляйте чужие бренды.",
  "bridge.wytunnel.handshakeHost": "Host (необязательно)",
  "bridge.wytunnel.handshakePath": "HTTP-путь",
  "bridge.wytunnel.handshakeWsHint":
    "Маскирует первый обмен под HTTP/1.1 101 Switching Protocols — естественно объясняет бинарный трафик AWG 3.1 на портах 14100+ без TLS SNI.",
  "bridge.wytunnel.handshakeData": "Полезная нагрузка (Base64, 1–600 байт)",
  "bridge.wytunnel.handshakeDataPreset": "Заголовок TLS",
  "bridge.wytunnel.handshakeDataHint":
    "Статический пакет (например, снятый дамп ClientHello). Фильтруется на входе автоматически.",
  "bridge.wytunnel.handshakeCustomRequired":
    "Укажите Base64-пакет для режима «Свой пакет»",
  "bridge.wytunnel.ebpf": "eBPF NIC offload (в прямом режиме)",
  "bridge.wytunnel.nodeTargetIp": "Целевой IPv4 ноды для моста (необязательно)",
  "bridge.wytunnel.nodeTargetIpPlaceholder": "Авто (публичный IP ноды)",
  "bridge.wytunnel.nodeTargetIpHint":
    "Задайте IPv4 ноды для подключения моста (полезно на мульти-IP серверах, если основной IP недоступен со стороны моста).",
  "bridge.manualCommandsFallback": "Команды для ручного запуска (резервный вариант)",
  "bridge.wytunnel.advanced": "Дополнительные параметры WyTunnel",
  "bridge.wytunnel.tunnels": "Туннели",
  "bridge.wytunnel.rtt": "RTT пула",
  "bridge.wytunnel.rotations": "Ротаций",
  "bridge.wytunnel.failovers": "Переключений",
  "bridge.wytunnel.sessions": "Сессий",
  "bridge.wytunnel.nodeSetup":
    "1. Установка на VPN-ноде (автоматически остановит и отключит неактивный frpc)",
  "bridge.wytunnel.bridgeSetup": "2. Установка на хосте моста",
  "bridge.wytunnel.bridgeRemove": "Удалить маршрут WyTunnel на мосте",
  "bridge.wytunnel.keepaliveInvalid": "Keepalive должен быть 0 (выкл) или от 5 до 300 секунд",
  "bridge.wytunnel.disableFrpcCmd": "Отключить неактивный frpc на ноде (0 RAM / 0 CPU)",
  "bridge.wytunnel.disableFrpsCmd": "Отключить неактивный frps на мосте (0 RAM / 0 CPU)",
  "bridge.wytunnel.releaseLabel": "WyTunnel {tag}",
  "bridge.wytunnel.releaseRefreshAria": "Проверить новый релиз WyTunnel",
  "bridge.wytunnel.releaseRefreshed": "Актуальный релиз WyTunnel: {tag}",
  "bridge.wytunnel.upgradeHint":
    "Доступно обновление WyTunnel до v{target}. Повторно выполните команды настройки маршрута на мосте и ноде для безопасного обновления.",
  "bridge.frps.enabledLabel": "Использовать frps на этом мосте",
  "bridge.frps.enabledHint":
    "Отключите, если все маршруты моста работают через WyTunnel — frps не будет потреблять RAM и CPU.",
  "bridge.frps.disabledBadge": "frps выкл",
  "bridge.frps.disabledHint":
    "frps отключён в настройках моста. Чтобы освободить память и CPU на хосте моста, выполните команду ниже:",
  "bridge.frps.enableCmdHint": "Чтобы запустить frps на хосте моста, выполните команду:",
  "bridge.frps.applyHost": "Применить frps на хосте",
  "bridge.frps.disableConfirm": "Остановить frps на мосте {name}? Маршруты через FRP перестанут работать.",
  "bridge.frps.applySuccess": "Состояние frps на мосте обновлено",
  "bridge.route.wytunnel": "WyTunnel",

  // Topology online counters
  "ov.map.onlineCount": "{count} онлайн",
  "ov.map.onlineTitle": "Активные ключи онлайн (окно 180 сек, без служебного зонда)",
  "ov.map.activeKeysCount": " · {count} ключей",

  // Manual server-change key update notices
  "keyCard.serverUpdateTitle": "Важные изменения на сервере — обновите ключ",
  "keyCard.serverUpdateBody":
    "Настройки сервера были обновлены. Заново скачайте или скопируйте ключ и импортируйте его в AmneziaVPN.",
  "notifyKeyUpdate.button": "Уведомить об обновлении ключа",
  "notifyKeyUpdate.activeBadge": "Уведомление активно",
  "notifyKeyUpdate.clear": "Сбросить уведомление",
  "notifyKeyUpdate.title": "Уведомить пользователей об обновлении ключа",
  "notifyKeyUpdate.desc":
    "На карточках активных ключей появится баннер с просьбой заново скачать конфиг. Уведомление пропадёт автоматически после скачивания владельцем.",
  "notifyKeyUpdate.noteLabel": "Пояснение для пользователей (необязательно)",
  "notifyKeyUpdate.notePlaceholder": "Например: обновили DNS и выходной IP",
  "notifyKeyUpdate.send": "Отправить уведомление",
  "notifyKeyUpdate.sentToast": "Уведомление отправлено ({count} активных ключей)",
  "notifyKeyUpdate.clearedToast": "Уведомление сброшено",

  // Per-variant protocols & Exit IP auto-rotation
  "egress.variantProtocols": "Протоколы варианта",
  "egress.variantProtocolsInherit": "Наследовать от ноды",
  "egress.autoRotateLabel": "Авторотация Exit IP при недоступности",
  "egress.autoRotateHint":
    "Если этот вход перестаёт отвечать и срабатывает алерт, панель автоматически переключит его на другой активный Exit IP из выбранного пула. Ключи пользователей менять не нужно (требуется режим Routed).",
  "egress.autoRotatePoolLabel": "Пул Exit IP для авторотации",
  "egress.autoRotatePoolEmpty": "Выберите хотя бы один Exit IP в пуле.",
  "egress.autoRotateRoutedWarning": "Авторотация срабатывает только в режиме Routed.",
  "egress.autoRotateBadge": "Авторотация ({count})",
  "egress.autoRotateLastAt": "Последняя авторотация: {time}",

  // Audit WyTunnel & key-update events
  "audit.exact.vpn_bridge.transport_updated": "Обновлены настройки транспорта моста",
  "audit.exact.vpn_bridge_route.transport_updated": "Изменён транспорт маршрута моста",
  "audit.exact.node.key_update_notified": "Отправлено уведомление обновить ключ (нода)",
  "audit.exact.node.key_update_notice_cleared": "Сброшено уведомление обновить ключ (нода)",
  "audit.exact.node.egress_key_update_notified": "Отправлено уведомление обновить ключ (Exit IP)",
  "audit.exact.node.egress_key_update_notice_cleared": "Сброшено уведомление обновить ключ (Exit IP)",
  "audit.exact.node.endpoint_key_update_notified": "Отправлено уведомление обновить ключ (вариант)",
  "audit.exact.node.endpoint_key_update_notice_cleared": "Сброшено уведомление обновить ключ (вариант)",
  "audit.exact.node.endpoint_egress_auto_rotated": "Авторотация Exit IP варианта при недоступности",
} as const;

const en = {
  // Language switch
  "lang.switch": "Switch language",

  // Theme toggle
  "theme.light": "Light theme",
  "theme.dark": "Dark theme",

  // Shared
  "common.cancel": "Cancel",
  "common.close": "Close",
  "common.add": "Add",
  "common.adding": "Adding…",
  "common.edit": "Edit",
  "common.save": "Save",
  "common.name": "Name",
  "common.actions": "Actions",
  "common.noData": "No data",
  "common.notFound": "Nothing found",
  "common.loadFailed": "Failed to load data",
  "common.downloadConf": "Download .conf",
  "common.downloadVpnFile": "Download .vpn",

  // Roles
  "role.user": "User",
  "role.admin": "Administrator",

  // Hint
  "hint.aria": "Hint",

  // Admin navigation / shell
  "nav.overview": "Overview",
  "nav.users": "Users",
  "nav.nodes": "Nodes and bridges",
  "nav.policy": "Policies",
  "nav.rules": "Routing",
  "nav.audit": "Audit log",
  "nav.logout": "Sign out",
  "admin.myKeys": "My keys",
  "admin.version": "Version",
  "admin.versionLinkAria": "Open version {value} in the repository",
  "admin.title": "VPN management",

  // Direct login page (server-side Google, when not behind Cloudflare)
  "login.title": "Sign in to the panel",
  "login.subtitle": "",
  "login.google": "Sign in",
  "login.notAllowed":
    "This account is not on the allowlist. Ask an administrator to add you.",
  "login.unavailable": "The service is temporarily unavailable. Try again.",
  "login.failed": "Sign-in failed. Please try again.",
  "login.logout": "Sign out",

  // Panel self-update (admin overview)
  "update.title": "Panel update",
  "update.current": "Current version",
  "update.built": "built",
  "update.commit": "commit",
  "update.button": "Update panel",
  "update.confirmTitle": "Update the panel?",
  "update.confirmBody":
    "The panel will pull a fresh image, run database migrations and restart. A short access interruption is possible (~1 minute). The database is backed up automatically before the update.",
  "update.confirm": "Update",
  "update.running": "Update in progress…",
  "update.runningHint":
    "The panel may become briefly unreachable and then come back. You can simply reload this page in a minute.",
  "update.scheduled": "Update started",
  "update.requestedBy": "requested by",
  "update.lastOk": "The last update succeeded",
  "update.lastFail": "The last update failed",
  "update.disabled": "The update mechanism is not installed on the host",
  "update.disabledHint":
    "Install the host worker once: sudo bash infra/prod/install-updater.sh",
  "update.unacknowledged":
    "The update request has been queued for {age} (acknowledgement deadline {deadline} s): the host has not picked it up. The request stays queued and is never retried automatically.",
  "update.unacknowledgedHint":
    "Check on the host: systemctl status panel-updater.path panel-updater.service, then scripts/repair-updater-units.sh --dry-run (changes nothing, shows the unit and queue state). Recovery is on the host; the panel does not retry the request.",
  "update.ageUnknown": "an unknown time",

  // Route profiles (shared)
  "route.full_tunnel": "All traffic",
  "route.ru_blacklist": "Outside Runet",

  // Protocols (shared)
  "protocol.awg2": "AWG 2.0",
  "protocol.awg3": "AWG 3.1",

  // Key states (status badge)
  "status.provisioning": "Provisioning",
  "status.active": "Active",
  "status.blocked": "Blocked",
  "emp.servers": "Servers",
  "emp.serversDetails": "Server details: addresses, traffic and services",
  "emp.connectionAddresses": "Connection addresses",
  "emp.addressesShareQuota": "All addresses on this server share one key limit.",
  "emp.nodeKeysUsed": "Keys on server: {used}",
  "emp.nodeQuotaUsed": "Keys: {used}/{limit}",
  "emp.serverOk": "Works",
  "emp.serverBlocked": "Blocked",
  "emp.serverUnknown": "No data",
  "emp.blockedSince": "since {since}",
  "status.disabled": "Disabled",
  "status.revoking": "Revoking",
  "status.revoked": "Revoked",
  "status.failed": "Error",

  // Device types
  "device.base": "Device",
  "device.unspecified": "Unspecified",
  "device.android": "Android",
  "device.ios": "iPhone iPad (iOS)",
  "device.macos": "macOS MacBook",
  "device.windows": "Windows PC",
  "device.linux": "Linux",
  "device.other": "Other",
  "device.name.android": "Android",
  "device.name.ios": "iPhone",
  "device.name.macos": "Mac",
  "device.name.windows": "PC",
  "device.name.linux": "Linux",

  // Employee dashboard
  "emp.title": "My VPN keys",
  "emp.loadingProfile": "Loading profile…",
  "emp.admin": "Administration",
  "emp.refresh": "Refresh",
  "emp.quotaUsage": "Key limit",
  "emp.quotaPerNode": "Up to {limit} on each server",
  "emp.nodeAddress": "Server address",
  "emp.quotaTotal": "Up to {limit} across all servers",
  "emp.requestMore": "Request more",
  "emp.devices": "Devices",
  "emp.newKey": "New key",
  "emp.noKeys": "No keys yet",
  "emp.noKeysHint":
    "Create a separate key for your computer or phone — it only takes a couple of seconds.",
  "emp.createFirst": "Create your first key",
  "routes.sectionTitle": "Adding rules to a profile",
  "routes.title": "Custom routes",
  "routes.subtitle": "Extra addresses layered on the base lists",
  "routes.hint":
    "Add your own IP addresses and subnets — they go through the VPN together with the profile's base list. A profile does not take site names, only addresses. The base list is hidden and applied automatically. Changes take effect on your next config export.",
  "routes.count": "{count} total",
  "routes.ipLabel": "IP addresses & subnets",
  "routes.ipPlaceholder": "e.g. 1.2.3.4 or 10.0.0.0/8",
  "routes.save": "Save routes",
  "routes.saving": "Saving…",
  "routes.saved": "Routes saved",
  "routes.saveFailed": "Could not save routes",
  "routes.badIp": "Invalid IP or subnet",
  // Site names saved before profiles became addresses-only. Shown, not deleted
  // behind the user's back; the card's Save is what removes them.
  "routes.staleDomainsTitle": "Old entries by site name",
  "routes.staleDomainsBody":
    "A profile sends addresses through the VPN, so these entries do nothing. They are shown so you can see them; the next time you save, they are removed.",
  "routes.staleDomainsClear": "Remove from the list",
  "routes.removeAria": "Remove {value}",
  "routes.bl.desc":
    "With Outside Runet, foreign sites and services on the list go through the VPN. The addresses you add also go through the VPN.",
  "emp.keyCreated": "Key created",
  "emp.rotateConfirm":
    "Reissue the key with the current rules? The old config will stop working — you will need to paste the new key on the device.",
  "emp.rotateToast":
    "The key is being updated. When the status turns “Active”, open “Show key” and paste the new one.",
  "emp.rotateFailed": "Failed to update the key",
  "emp.configRefreshToast":
    "Config refreshed. Import it in the app in place of the old connection.",
  "emp.configRefreshUnavailable":
    "This key's config cannot be refreshed: the server issued it in AmneziaWG 2.0 compatibility mode.",
  "emp.configRefreshRetry":
    "The config changed while it was being refreshed. Try again.",
  "emp.configRefreshFailed": "Failed to refresh the config",
  "emp.revokeConfirm":
    "Revoke this key? The device will immediately lose access.",
  "emp.revoked": "Key revoked",
  "emp.revokeFailed": "Failed to revoke the key",
  "emp.renameToast": "Key renamed",
  "emp.renameReissueToast":
    "Key renamed and being reissued. Once the status turns “Active”, download the new config with the new name.",
  "emp.renameFailed": "Failed to rename the key",
  "quota.cellsAria": "{used} of {limit} keys",
  "quota.cellsIssuedAria": "{used} keys on this server",
  "quota.noKeysOnServer": "no keys",
  "quota.cellIssued": "Key issued",
  "quota.cellFree": "Free slot",

  // Key card
  "keyCard.rulesSoftTitle": "Site list updated",
  "keyCard.rulesSoftBody":
    "The site list for “{profile}” has been updated. Your current connection keeps working — if a site stops opening, copy the key or download .vpn below and replace the connection in the app.",
  "keyCard.rulesUpdatedTitle": "Key update recommended",
  "keyCard.redownload": "Get updated key",
  "keyCard.rulesUpdatedBody":
    "The VPN site list for “{profile}” has been updated. Your current connection keeps working, but we recommend copying the updated key or downloading the .vpn file and replacing the connection in the app.",
  "keyCard.rulesUpdatedNote": "What changed: {note}",
  "keyCard.created": "Created: ",
  "keyCard.lastSeen": "Last seen",
  "keyCard.traffic": "Traffic: ",
  "keyCard.reissue": "Reissue",
  "keyCard.reissueTip":
    "Issue a new key with the current rules. The old one will stop working — reinstall the config on the device.",
  "keyCard.refreshConfig": "Refresh config",
  "keyCard.refreshConfigTip":
    "New obfuscation parameters for this device. The key stays the same, and the old connection keeps working until you replace it with the new config.",
  "awgSettings.from.key": "from the key",
  "awgSettings.from.userDevice": "from the user's device rule",
  "awgSettings.from.user": "from the user",
  "awgSettings.from.device": "from the device rule",
  "awgSettings.from.address": "from the address",
  "awgSettings.from.node": "from the server",
  "awgSettings.from.profile": "from the profile",
  "awgSettings.from.default": "default",
  "awgSettings.from.keys": "per key, from its address and server",
  "awgSettings.from.levels": "from the user, address and server",
  "awgSettings.inheritLevels": "Inherit from the user, address and server",
  "awgSettings.mtuInherit": "Inherit: {mtu} ({source})",
  "awgSettings.mtuInheritUnknown": "Inherit ({source})",
  "awgSettings.mtuOwn": "Own value",
  "awgSettings.mtuOwnHint": "From 1280 to 1420. Choose “Inherit” to return to the value above.",
  "awgSettings.mtuInheritHint": "Now {mtu} ({source}); follows the level above.",
  "awgSettings.mtuInheritHintUnknown": "Taken {source}.",
  "awgSettings.inheritFrom": "Inherit {source}: {profile}",
  "awgSettings.inheritKeyLevels": "Inherit from each key's address and server",
  "awgSettings.noProfile": "No profile",
  "awgSettings.summary": "Config: {profile} ({profileSource}) · MTU {mtu} ({mtuSource})",
  "awgSettings.manual": "Own settings",
  "awgSettings.manualTip": "This key has its own profile or MTU (set on the key, the user or a device rule). The probe does not check such settings.",
  "awgSettings.notProbed": "Not checked by the probe",
  "awgSettings.reimportNote": "Changes apply to the next config download. A device that already imported the config needs to import it again. The probe does not check these settings.",
  "awgSettings.resetAll": "Inherit everything",
  "awgSettings.edit": "Configuration settings",
  "awgSettings.keyTitle": "Key configuration settings",
  "awgSettings.keyHint": "Visible to administrators only. This key's own profile and MTU, over the user's, address's and server's settings.",
  "awgSettings.keyDialogDescription": "This key's own profile and MTU. They take precedence over the user's, address's and server's settings.",
  "awgSettings.userTitle": "User configuration settings",
  "awgSettings.userDescription": "Set the general profile and MTU for this user's AWG 3.1 keys on all servers. Priority is key, user device rule, user, address device rule, address, then server.",
  "awgSettings.userSummary": "Profile: {profile} · MTU: {mtu}",
  "awgSettings.inherits": "inherited",
  "awgRules.title": "Device type rules",
  "awgRules.hint": "A profile and MTU for this address's keys of one device type. User and key settings take precedence over rules.",
  "awgRules.none": "No rules: every device gets the address's settings.",
  "awgRules.add": "Add a rule for a device type",
  "awgRules.remove": "Remove",
  "awgRules.summary": "Profile: {profile} · MTU {mtu}",
  "awgRules.profileFromAddress": "as the address",
  "awgRules.empty": "Set a profile, an MTU or both.",
  "awgRules.userHint": "A profile and MTU for this user's keys of one device type, on any server. A rule takes precedence over the user's general settings; a key's own settings take precedence over the rule.",
  "awgRules.userNone": "No rules: every device of this user gets the user's general settings.",
  "awgRules.profileFromUser": "as the user",
  "awgRules.profileFromKeys": "as the key's address and server",
  "awgRules.count": "devices: {count}",
  "awgUser.tab.profile": "Profile and MTU",
  "awgUser.tab.devices": "Devices",
  "awgUser.tab.keys": "Keys",
  "awgUser.inEffect": "Now in effect",
  "awgUser.inEffectHint": "What the next download of each AWG 3.1 key of this user gets, and where it comes from.",
  "awgUser.noKeys": "This user has no AWG 3.1 keys in use.",
  "clientParams.title": "Client parameters",
  "clientParams.open": "Parameters",
  "clientParams.keyAction": "Client parameters in the key's config",
  "clientParams.nodeAction": "Client parameters: {name}",
  "clientParams.keyDescription": "What the next download of this key's config gets. Keys, addresses, DNS and endpoints are not shown.",
  "clientParams.nodeDescription": "What the probe's service key on this server gets, i.e. what the probe measures: the address and server settings only, without device rules.",
  "clientParams.group.junk": "Junk packets (J)",
  "clientParams.group.server": "Sizes and headers (S, H)",
  "clientParams.group.signature": "Signature packets (I1–I5)",
  "clientParams.group.timings": "Padding and timings",
  "clientParams.group.mtu": "MTU",
  "clientParams.serverScope": "server",
  "clientParams.serverScopeTip": "Set by the server and must match it; the client profile does not change them.",
  "clientParams.issued": "issued by the node: {value}",
  "clientParams.issuedLegend": "Where a value differs from the original, what the node issued is shown muted below it.",
  "clientParams.copy": "Copy {name}",
  "clientParams.copied": "{name} copied",
  "clientParams.loadFailed": "Could not load the parameters.",
  "clientParams.retry": "Retry",
  "clientParams.loading": "Loading the parameters…",
  "clientParams.noSampleKey": "This server has no probe service key yet. Register the probe and wait for its first run: the parameters will show up here.",
  "clientParams.unsupported": "Only AWG 3.1 keys have these parameters.",
  "clientParams.keyNotFound": "Key not found: it may have been deleted.",
  "awgPin.title": "Pin to the user",
  "awgPin.hint": "Copies the profile and MTU this key gets now into its owner's settings, so later server and address edits no longer reach them. The profile settings are copied, not the drawn values: each key still gets its own.",
  "awgPin.user": "Pin for the user",
  "awgPin.device": "Pin for the user's devices: {device}",
  "awgPin.deviceUnavailable": "This key has no device type, so no device type rule can be set from it.",
  "awgPin.confirmUser": "Pin for the user?",
  "awgPin.confirmDevice": "Pin for the user's “{device}” devices?",
  "awgPin.writes": "Will be written: profile {profile}, MTU {mtu}.",
  "awgPin.replaces": "Replaces the current: profile {profile}, MTU {mtu}.",
  "awgPin.replacesNothing": "Nothing is set here yet.",
  "awgPin.fromKeyProfile": "The profile is set on the key itself: it is copied too.",
  "awgPin.fromKeyMtu": "The MTU is set on the key itself: it is copied too.",
  "awgPin.keptTypes": "Devices with their own rule ({types}) keep their rule.",
  "awgPin.reimport": "Applies to the user's next config downloads; configs already imported need to be imported again.",
  "awgPin.confirm": "Pin",
  "awgPin.done": "Settings pinned",
  "awgPin.unchanged": "Already the same values: nothing changed",
  "generator.title": "Configuration settings",
  "generator.description": "Settings apply when issuing or downloading a configuration again. Reimport it into the client after changes.",
  "generator.target": "Scope",
  "generator.node": "Node",
  "generator.inheritNode": "Inherit node settings",
  "generator.inheritDefault": "Use defaults",
  "generator.preset": "Preset",
  "generator.issued": "Issued",
  "generator.dns_response": "DNS response",
  "generator.dns_response_random_ttl": "DNS response with random TTL",
  "generator.dns_response_randomized": "DNS response (extended randomization)",
  "generator.dns_response_random": "DNS response (random domain, TTL & IP)",
  "generator.dns_query": "DNS query",
  "generator.stun": "STUN request",
  "generator.no_i": "No I-packets",
  "generator.none": "No I-packets",
  "generator.randomized": "Randomized (DNS/STUN/noise + CPA + timings)",
  "generator.amnezia_default": "Stock AmneziaVPN (CPA 10–100)",
  "generator.custom": "Custom",
  "generator.mtu": "Client MTU",
  "generator.jmaxGap": "Jmax to Jmin gap (Jmax = Jmin + gap)",
  "generator.min": "Min",
  "generator.max": "Max",
  "generator.iMode": "I mode",
  "generator.iCount": "I count",
  "generator.mixed": "DNS, STUN and noise mixed",
  "generator.noise": "Noise",
  "generator.cpa": "Content padding addition (CPA)",
  "generator.timings": "Set timings",
  "generator.invalid": "Check values and ranges.",
  "generator.saved": "Settings saved",
  "generator.randomizeKeys": "Randomize user keys",
  "generator.randomizeKeysHint": "On: every key gets its own values in the preset's style. Off: all keys get the same values. Off by default for Custom.",
  "generator.randomizeKeysLegacyCustom": "This Custom profile was saved before the switch existed: keys currently get their own values. Any edit gives every key the same values.",
  "generator.dns_query_aaaa": "DNS AAAA query",
  "generator.dns_query_aaaa_full": "DNS AAAA query + CPA and timings",
  "generator.dns_query_https": "DNS HTTPS query",
  "generator.dns_query_https_full": "DNS HTTPS query + CPA and timings",
  "generator.dns_query_burst": "Three DNS queries",
  "generator.dns_query_burst_full": "Three DNS queries + CPA and timings",
  "generator.dns_query_stun": "DNS query + STUN",
  "generator.dns_query_stun_full": "DNS query + STUN + CPA and timings",
  "generator.stun_dns_response": "STUN + DNS response (random domain, TTL & IP)",
  "generator.stun_dns_response_full": "STUN + DNS response (random domain, TTL & IP) + CPA and timings",
  "generator.noise_full": "Noise + CPA and timings",
  "generator.dns_response_randomized_full": "DNS response (extended randomization) + CPA and timings",
  "generator.varied": "A different I profile for each key",
  "generator.varied_full": "A different I profile for each key + CPA and timings",
  "users.keyCreatedAt": "Created",
  "users.keyConfigUpdatedAt": "Configuration updated",
  "keyCard.rename": "Rename",
  "keyCard.renameTitle": "Rename key",
  "keyCard.renameDesc":
    "Change the device name this key was issued under.",
  "keyCard.renameLabel": "Device name",
  "keyCard.renamePlaceholder": "e.g. Work laptop",
  "keyCard.renameReissueTitle": "The key will be reissued",
  "keyCard.renameReissueBody":
    "The new name is part of the connection the client shows, so the current config will stop working. Once the status turns “Active” again, download the new config.",
  "keyCard.renameQuietTitle": "No reissue needed",
  "keyCard.renameQuietBody":
    "This key's device name is not part of the connection name the client shows — it is not displayed anywhere. The current config keeps working as before.",
  "keyCard.provisioning": "Creating…",
  "keyCard.showQr": "Show QR code",
  "keyCard.qrShort": "QR",
  "keyCard.qrAndLink": "QR code and link",
  "keyCard.revoke": "Revoke key",
  "keyCard.copy": "Copy key",
  "keyCard.copying": "Copying…",
  "keyCard.copied": "Copied",
  "keyCard.copyFail": "Failed",
  "keyCard.copyToast": "Key copied — paste it into AmneziaVPN",
  "keyCard.copyErrToast": "Failed to copy the key",
  "keyCard.fileOnly": "File only",
  "keyCard.fileOnlyWhy":
    "Download the .vpn file and open it in AmneziaVPN.",

  // Create-key wizard
  "wizard.proto.awg3.label": "AmneziaWG 3.1",
  "wizard.proto.awg3.desc": "Header protection and trailers (recommended)",
  "wizard.proto.awg2.label": "AmneziaWG 2.0",
  "wizard.proto.awg2.desc": "Compatibility with older clients",
  "wizard.route.full_tunnel.desc": "All traffic goes through the VPN",
  "wizard.route.easySetup": "Easy setup",
  "wizard.route.noQr": "No QR code",
  "wizard.route.ru_blacklist.desc":
    "Only foreign sites and services go through the VPN. Refresh and paste the key again periodically to keep the list of foreign destinations up to date.",
  "wizard.recommended": "Recommended",
  "wizard.awg3Hint": "Requires AmneziaVPN {version}+",
  "wizard.rulesNotActive": "Rules not activated yet",
  "wizard.profileDisabled": "Profile selection disabled by the administrator",
  "wizard.createFailed": "Failed to create the key",
  "wizard.title": "New VPN key",
  "wizard.desc": "One key is meant for a single device.",
  "wizard.deviceType": "Device type",
  "wizard.namePlaceholder": "E.g., work laptop",
  "wizard.nameDisplay": "Key name shown in the client",
  "wizard.nameDisplayHint":
    "What the connection title is built from inside the AmneziaVPN app. Set when the key is created and not changed later.",
  "wizard.nameDisplay.server": "Server name",
  "wizard.nameDisplay.label": "Key name",
  "wizard.nameDisplay.number": "Key number",
  "wizard.nameDisplayPreview": "In the client: {value}",
  "wizard.server": "Server",
  "wizard.endpoint": "Server address",
  "wizard.endpointHint": "Choose another server if needed",
  "emp.serverViaBridge": "{name} via bridge",
  "wizard.serverPlaceholder": "Select a server",
  "wizard.serverQuota": "keys {used}/{limit}",
  "wizard.serverKeys": "keys {used}",
  "wizard.serverQuotaHint":
    "The key limit is counted per server. A server that already reached its limit cannot be selected.",
  "wizard.serverQuotaHintGlobal":
    "The limit is shared by every server: {used} of {limit} used.",
  "wizard.serverFull": "This server has already reached its key limit.",
  "wizard.poolFull": "The shared key limit is used up.",
  "wizard.protocol": "Protocol",
  "wizard.protocolHint":
    "AmneziaWG 3.1 masks headers and adds random trailers — harder to detect. 2.0 is kept for older clients.",
  "wizard.routing": "Routing",
  "wizard.routingHint":
    "Defines which traffic goes through the VPN. The profile is embedded in the key at creation — later it can only be changed by reissuing.",
  "wizard.routingLocked":
    "The administrator allowed only “All traffic”. Other profiles are unavailable.",
  "wizard.creating": "Creating…",
  "wizard.create": "Create key",

  // "How do I make a key?" dialog — the form only. Anything about installing
  // the client or connecting belongs to install.* instead.
  "keyHelp.button": "Not sure how to create a key ←",
  "keyHelp.title": "How to create a key",
  "keyHelp.desc": "What each field of the create-key form means.",
  "keyHelp.deviceOneEach":
    "Each device needs its own key. Sharing one between two devices is unstable: they interfere with each other and the connection may drop.",
  "keyHelp.sampleNode": "location",
  "keyHelp.thenConnect": "How to connect →",
  "keyHelp.deviceBody":
    "Pick the device you will connect from. One key is for one device — make another for the second.",
  "keyHelp.nameBody":
    "How you will tell this key from your others. You can leave it as it is.",
  "keyHelp.namesBody":
    "This is how the key will show up in your app, so you do not mix them up. The “in the client” line is a live preview.",
  "keyHelp.serverBody":
    "Always take the recommended one. There are usually several locations available — any of them will do.",
  "keyHelp.alwaysWorks": "standard, dependable",
  "keyHelp.noGuarantee": "no guarantee",
  "keyHelp.routingBody":
    "The dependable one. If something is not working for you, pick this.",
  "keyHelp.profilesIntro":
    "The Outside Runet profile stores its address list in the key.",
  "keyHelp.blacklistBody":
    "Only foreign sites and services on the list go through the VPN. Periodically refresh the key and add it again in AmneziaVPN to get the latest list. Copy and paste the key into the app or open the downloaded .vpn file. This profile has no QR code.",
  "keyHelp.troubleTitle": "If something is not working",
  "keyHelp.troubleBody":
    "Change the server, or switch the routing to “All traffic”. If you are on mobile data, moving to Wi-Fi often fixes access problems.",

  // The install step shown after a regular user's first key.
  "installReminder.title": "A required step: the AmneziaVPN app",
  "installReminder.desc":
    "Your key is ready. One thing left, and without it there is no connection.",
  "installReminder.headline":
    "Install AmneziaVPN — or update the copy you already have",
  "installReminder.mandatory":
    "This step is required. Without it the VPN will not work.",
  "installReminder.why":
    "This key is issued for the AmneziaWG 3.1 protocol, and only AmneziaVPN {version} or newer can read it. An older app simply will not accept the key.",
  "installReminder.looksFine":
    "The old app still starts and still looks like it is working — there will be no connection all the same. That is why you need to update even if AmneziaVPN is already installed.",
  "installReminder.confirm": "I have read this, let us go",
  // Round two. "Sure you did" rather than a literal "I do not believe you read
  // it": the Russian is teasing, and the flat translation reads as an
  // accusation. This is the English formula for the same raised eyebrow.
  "installReminder.confirmAgain": "This time I really did read it",
  "installReminder.doubt": "Sure you did",
  "installReminder.next": "Next",
  "installReminder.challenge":
    "Once more: tick the box to confirm you read it. “Next” is disabled until you do.",
  "installReminder.nextHint":
    "“Next” opens the guide: what to download for your device, and how to add the key.",

  "updateNotice.title": "Update the app before entering the key",
  "updateNotice.posterAlt":
    "Poster: “And you — did you update Amnezia before entering the key?!”",
  "updateNotice.why": "Only AmneziaVPN {version} and newer can read this key.",
  "updateNotice.looksFine":
    "An older app starts, looks healthy, and simply never connects.",
  "updateNotice.signLabel": "Sign here",
  "updateNotice.signHint": "finger or mouse",
  "updateNotice.clear": "Clear",
  "updateNotice.cannotSign": "Cannot sign?",
  "updateNotice.fallbackLabel": "I confirm the app is up to date",
  "updateNotice.agree": "Agreed",
  "updateNotice.stamp": "Agreed",
  "updateNotice.bandWaiting": "The button wakes up once you sign",
  "updateNotice.bandReady": "Signature accepted",

  // Config download dialog
  "config.keyCopied": "Key copied",
  "config.copyFailed": "Failed to copy",
  "config.copyTooLong": "This key is too long to paste into AmneziaVPN. Download the .vpn file and open it in the app.",
  "config.title": "Key: {label}",
  "config.refreshedHint":
    "This is the refreshed config. Import it and remove the previous connection in the app; until then the old one keeps working.",
  "config.refreshedImportHint":
    "Your previous connection keeps using its old endpoint. Import the refreshed key to replace it.",
  "config.desc":
    "Paste the link into AmneziaVPN (“Connect by link”) or scan the QR code with your phone camera.",
  "config.descSplit": "Copy the key and paste it into AmneziaVPN (“Connect by link”), or download the .vpn file and open it in the app.",
  "config.descFileOnly": "Download the file and open it in AmneziaVPN.",
  "config.loadFailed": "Failed to load the key.",
  "config.connectionKey": "Connection key (vpn://)",
  "config.done": "Done",
  "config.copy": "Copy",
  "config.qr": "QR code",
  "config.qrAlt": "Connection QR code",
  "config.qrHint": "Point your phone camera at the code — it opens AmneziaVPN",
  "config.qrZoom": "QR code size",
  "config.qrZoomHint":
    "Not scanning? Open the code full screen — on a monitor or a laptop screen that helps most.",
  "config.qrMaximize": "Show the code full screen",
  "config.qrFullscreen": "Full-screen QR code",
  "config.qrAudienceLabel": "What will you scan with?",
  "config.qrForCamera": "Phone camera",
  "config.qrForApp": "VPN app",
  "config.qrForAwg": "AmneziaWG",
  // Names AmneziaVPN only: whether Default VPN's shipped scanner reads this
  // format has not been confirmed on a device (see qrFrames.ts), so this must
  // not promise it does.
  "config.qrHintApp":
    "In AmneziaVPN, tap Add → Scan QR code, then point it at this code",
  "config.qrHintAwg":
    "In the AmneziaWG app, use its QR import — this is a plain WireGuard config, not the AmneziaVPN app's container format",
  "config.qrAppWarning":
    "Only the app itself can read this code. A plain camera app cannot.",
  "config.qrAwgWarning":
    "A plain camera can scan this code, but it only shows the raw config text — importing it needs AmneziaWG's own QR scanner.",
  "config.qrSwitchToApp":
    "Scanning from inside AmneziaVPN? Open the code for the app",
  "config.qrSwitchToAwg":
    "Using the AmneziaWG app? Open its code",
  "config.qrSwitchToCamera":
    "Scanning with your phone's ordinary camera? Go back to the camera code",
  "config.qrFrameModeAria": "How the frames are shown",
  "config.qrFrameModeAnimated": "Animation",
  "config.qrFrameModeStatic": "Static",
  "config.qrFramesLoop":
    "The frames change by themselves and repeat in a loop — keep the camera on the code until the app has collected every frame",
  "config.qrFramesManual":
    "The frame is held still — step through the frames with the arrows until the app has collected every one",
  "config.qrFrameCounter": "Frame {current} of {total}",
  "config.qrFramePrev": "Previous frame",
  "config.qrFrameNext": "Next frame",
  "config.qrFramesFailed": "Could not load the code for the app",
  "config.qrFramesRetry": "Try again",
  "config.fileOnlyTitle": "This profile works through a file only",
  "config.fileOnlyBody":
    "Open the file in AmneziaVPN (Add → From file).",
  "config.otherFormat": "Another file format",
  "config.fileShapesHint":
    "The .conf file is for awg-quick on Linux and AmneziaWG router firmware. The app opens it too, but the connection still arrives called \"Server 1\".",

  // Install guide dialog (user page)
  "install.button": "How to connect",
  "keyCard.guideShort": "Guide",
  "install.title": "Install AmneziaVPN and connect",
  "install.desc":
    "Three steps: install the app, add the key, what to try if it does not work.",
  "install.opensNewTab": "Opens in a new tab",
  "install.latestVersion": "Latest version: {version}",
  "install.linksUnavailable":
    "Could not fetch the links. Reload the page or try again later.",
  "install.linksStale":
    "Could not check the release. The buttons open the releases page.",

  "install.installTitle": "Install the app",
  "install.platform.windows": "Windows",
  "install.platform.macos": "macOS",
  "install.platform.linux": "Linux",
  "install.platform.android": "Android",
  "install.platform.ios": "iPhone and iPad",
  "install.chooseTitle": "Choose your device",
  "install.showQr": "Show QR",
  "install.qrAlt": "QR code linking to the app",
  "install.qrHint":
    "Point your phone camera at it to open the app page.",
  "install.videoTitle": "Walkthrough video",
  "install.videoSoon": "A video will appear here.",
  "install.chooseHint": "Pick a device above.",
  // One platform per line, no commas: in a three-up grid this label is the
  // only one that wraps, and comma-separated it broke wherever the column
  // happened to end ("Windows" / ", macOS, Linux"). The card names three
  // things, so it lists three.
  "install.group.desktop": "Windows\nmacOS\nLinux",
  "install.group.android": "Android",
  "install.group.ios": "iPhone and iPad (iOS)",
  "install.pickFile": "Pick the file for your system",
  "install.iosAmneziaTitle": "If your Apple account is not Russian",
  "install.iosAmneziaBody":
    "Then you can install AmneziaVPN itself — it does more. It is hidden from the Russian App Store.",
  "install.iosAmneziaOpen": "Open AmneziaVPN on the App Store",
  "install.iosAmneziaWgTitle": "Using a separate WireGuard client?",
  "install.iosAmneziaWgBody":
    "AmneziaWG is a separate app: it reads a plain WireGuard config, not AmneziaVPN's container format.",
  "install.iosAmneziaWgOpen": "Open AmneziaWG on the App Store",
  "install.desktopNote":
    "Run the downloaded file and follow the installer.",
  // See the Russian block: the app survives its own window on Windows, and
  // pressing Retry without quitting it shows the same box again.
  "install.busyTitle": "The installer shows a warning?",
  "install.busyStep1": "Right-click the AmneziaVPN icon next to the clock.",
  "install.busyStep2": "Choose “Quit AmneziaVPN”.",
  "install.busyStep3": "Go back to the installer and press “Retry”.",
  "install.busyWarningAlt": "The installer window saying AmneziaVPN is active",
  "install.busyTrayAlt": "The AmneziaVPN tray menu on Windows",
  "install.iosNote":
    "In the Russian App Store the app is called Default VPN — install that one.",
  // Says only what is known. What a client does with a profile key on iOS has
  // not been checked on a device, and a claim a user acts on has to be one we
  // can stand behind.
  "install.iosProfileWarning":
    "Route profiles are not available on iPhone and iPad — create an “All traffic” key.",
  "install.versionNote":
    "AmneziaWG 3.1 keys work in client {version} or newer.",
  "install.apkTitle": "Google Play will not open?",
  "install.apkIntro":
    "Install the official AmneziaVPN APK from the releases page.",
  "install.apkStep1": "Tap the button below and wait for the download.",
  "install.apkStep2":
    "Open the downloaded file: the notification shade, or Files → Downloads.",
  "install.apkStep3":
    "Allow installing from the source if Android asks, then tap Install.",
  "install.apkDownload": "Download the APK",
  "install.apkOtherBuilds":
    "A 32-bit device, or Android 9-10? Pick the matching file on the release page.",

  "install.modeLabel": "Level of detail",
  "install.modeSimple": "Simple",
  "install.modeAdvanced": "Detailed",
  "install.longKeyBody":
    "A key with a profile is very long — a messenger truncates it. Open this site on the phone itself and copy the key there.",
  "install.longKeyFile": "Or send the phone the .vpn file instead.",
  "install.addTitle": "Add the key",
  "install.addStep1": "On the key card, press Copy.",
  "install.addStep2": "In the app: + → Insert, and paste the key.",
  "install.addStep3": "Tap Connect.",

  "install.fileTitle": "The second way: a .vpn file",
  "install.fileBody":
    "The “.vpn” button saves the key as a file. Open it in the app — the connection arrives under its own name.",
  "install.fileSplitBest":
    "If an Outside Runet key is too long to paste, download and open its .vpn file.",
  "install.fileHow":
    "The plain WireGuard app will not open this file — it has to be AmneziaVPN.",
  "install.fileConfFallback":
    "The .conf file is for awg-quick on Linux and AmneziaWG router firmware. Plain WireGuard will not open that one either, and the app renames the connection.",

  "install.fileStep1": "On the key card, press “.vpn”.",
  "install.fileStep2":
    "In AmneziaVPN tap “+” → “Import from file” and pick the downloaded file.",
  "install.fileStep3": "Tap “Connect”.",
  "install.routesWhy":
    "On a restricted profile a site you need may not open. Add its IP address here and it goes through the VPN.",
  "install.routesWhenNot":
    "“All traffic” does not need it. Rules reach a key at its next export.",
  "install.fixTitle": "If it does not work",
  "install.fixServer": "Create a key on a different server.",
  "install.fixFullTunnel":
    "Try an “All traffic” key — that shows whether the problem is the network or the rules.",
  "install.fixAmneziaDns":
    "In AmneziaVPN's settings, turn off “Use Amnezia DNS servers”: with it on, the connection succeeds while no site opens.",
  "install.fixUpdate":
    "Update AmneziaVPN: an outdated client is a common cause.",
  // The last thing in the guide, and behind the detailed switch: the reader who
  // wants rules by site name has to give up the profile to get them.
  "install.sitesTitle": "Rules by site name",
  "install.sitesBody":
    "A profile sends addresses through the VPN, not site names. If you need a rule by name, take an “All traffic” key and add the sites in the app itself: it looks up their addresses on your device.",
  "install.sitesWhere":
    "In AmneziaVPN: Settings → Connection → Site-based split tunnelling.",
  "quota.sent": "Request sent to the administrator",
  "quota.sendFailed": "Failed to send the request",
  "quota.title": "Additional keys",
  "quota.desc": "Request a higher key limit from the administrator.",
  "quota.additional": "How many more key slots to request",
  "quota.target": "Which server",
  "quota.targetAll": "Every server",
  "quota.currentLimit": "Available now: {limit}",
  "quota.willBecome": "Will become {total} on each server",
  "quota.willBecomeNode": "Will become {total} on \"{node}\"",
  "quota.willBecomeTotal": "Will become {total} across all servers",
  "quota.reason": "Reason",
  "quota.reasonPlaceholder":
    "For example: a work laptop and a phone, and not enough keys for both.",
  "quota.reasonOptional": "Optional, but a short note helps.",
  "quota.sending": "Sending…",
  "quota.submit": "Send request",

  // Traffic
  "traffic.rangeToday": "Today",
  "traffic.range7": "7 days",
  "traffic.range30": "Month",
  "traffic.noData": "No traffic data for this period",
  "traffic.none": "No traffic yet",
  "traffic.total": "Total: ",
  "traffic.received": "Received",
  "traffic.sent": "Sent",

  // Node select
  "nodeSelect.allNodes": "All nodes available",
  "nodeSelect.noNodes": "No available nodes",

  // Protocol select
  "protoSelect.recommended": "recommended",
  "protoSelect.legacy": "legacy",
  "protoSelect.unsupported": "not supported",

  // Admin data (toasts)
  "adminData.actionDone": "Action completed",
  "adminData.actionFailed": "Action failed",

  // Admin overview
  "ov.stateActive": "Active",
  "ov.stateDisabled": "Disabled",
  "ov.stateProvisioning": "Provisioning",
  "ov.stateRevoking": "Revoking",
  "ov.stateRevoked": "Revoked",
  "ov.stateFailed": "Failed",
  "ov.activeKeys": "Active keys",
  "ov.onlineNow": "Online now",
  "ov.totalTraffic": "Total traffic",
  "ov.users": "Users",
  "ov.usersSub": "{active} active · {disabled} disabled",
  "ov.nodesHealthy": "Nodes (healthy)",
  "ov.quotaRequests": "Limit requests",
  "ov.byProtocol": "By protocol",
  "ov.byRouting": "By routing",
  "ov.byStatus": "By status",
  "ov.trafficSummary": "Traffic by period",
  "ov.serversTitle": "Servers",
  "ov.noServers": "No servers added yet",
  "ov.checksFailing": "{count} failing",
  "ov.staleKeysTitle": "Stale keys ({days}+ days with no handshake)",
  "ov.staleKeysSub": "across {users} users",
  "ov.staleKeysNever": " · {count} never connected",
  "ov.staleKeysNone":
    "Every issued key has connected within the last {days} days.",
  "ov.staleKeysFreshNote":
    "Not counted: {count} new keys have not connected yet. They are younger than {days} days.",
  "ov.staleKeysOf": "{stale} of {held} keys",
  "ov.staleOldest": "longest: {age}",
  "ov.showAll": "Show all",
  "ov.quotaReqTitle": "Quota increase requests",
  "ov.colEmployee": "Employee",
  "ov.colTarget": "Server",
  "ov.quotaTargetAll": "Every server",
  "ov.quotaReplacesPerNode":
    "Approving this replaces the user's per-server limits ({count}).",
  "ov.quotaTargetCoerced":
    "The request named \"{node}\". The limit is now shared, so approving raises the total.",
  "ov.colNewLimit": "New limit",
  "ov.colLimitChange": "Limit: now → requested",
  "ov.colReason": "Reason",
  "ov.colDate": "Date",
  "ov.approve": "Approve",
  "ov.reject": "Reject",
  "ov.noRequests": "No new quota increase requests",

  // Admin users
  "users.deact.admin_offboard": "disabled manually",
  "users.deact.access_removed": "Cloudflare access revoked",
  "upolicy.allowKeyCreation": "Key creation",
  "upolicy.allowNodeSelection": "Node selection",
  "upolicy.useBridge": "Use bridge",
  "upolicy.allowRouteProfileSelection": "Routing selection",
  "upolicy.allowCustomRoutes": "Custom routes",
  "upolicy.allowConfigRedownload": "Re-download",
  "upolicy.allowQrDownload": "QR codes",
  "upolicy.allowConfDownload": "Download .conf",
  "upolicy.allowSelfRevoke": "Self-revoke",
  "upolicy.showLastUsed": "Last activity",
  "upolicy.showTraffic": "Traffic volume",
  "upolicy.showNodeAddress": "Server address",
  "upolicy.showInstallReminder": "Install reminder",
  "upolicy.showUpdateNotice": "Signature before the key",
  "users.noticesReset": "Show the notices again",
  "users.noticesTip":
    "Signed: install {install} of {installOf}, update {update} of {updateOf}. A reset brings both back for this user.",
  "users.noticesResetConfirm":
    "Show {email} the install reminder and the update notice again?",
  "users.filter.all": "All",
  "users.filter.inactive": "Inactive ({days}d)",
  "users.filter.stalekeys": "With stale keys",
  "users.filter.online": "Online now",
  "users.filter.nokeys": "No keys",
  "users.filter.admins": "Administrators",
  "users.filter.disabled": "Disabled",
  "users.filter.bridged": "Through a bridge",
  "users.filter.bridgepending": "Waiting for a bridge config",
  "users.sort.name": "By name",
  "users.sort.activity": "By activity",
  "users.sort.keys": "By key count",
  "users.sort.traffic": "By traffic",
  "users.sort.stale": "By stale keys",
  "users.domainFilterAll": "All domains",
  "users.title": "Users and keys",
  "users.summary": "{users} users · {keys} keys",
  "users.summaryShown": " · showing {shown}",
  "users.searchPlaceholder": "Search by name or e-mail…",
  "users.addBtn": "User",
  "users.noUsers": "No users yet",
  "users.selectLeft": "Select a user on the left",
  "users.added": "User added",
  "users.addFailed": "Failed to add",
  "users.roleAdminLabel": "make an administrator",
  "users.roleRemoveLabel": "remove the role",
  "users.roleConfirm": "Are you sure you want to {label} {email}?",
  // Step 1 of the ladder: disables the account and revokes its keys. This is
  // reversible (see "Restore") -- it must NOT read as an eventual deletion,
  // which is a second, separate button pressed on the account once it is
  // already disabled.
  "users.offboardConfirm":
    "Disable {email}? The account will be disabled and its keys revoked. This can be undone by restoring the user.",
  "users.keysWord": "keys",
  "users.onlineCount": "{count} online",
  "users.limitNode": "Limits and servers:",
  "users.limitModeGlobalShort": "total",
  "users.limitModePerNodeShort": "per server",
  "users.default": "default",
  "users.policies": "Policies",
  "users.removeAdmin": "Remove admin",
  "users.makeAdmin": "Make admin",
  "users.reinstate": "Restore",
  "users.delete": "Delete",
  // Step 2 of the ladder: shown only on an already-disabled account, and
  // irreversible unlike the button above.
  "users.deletePermanently": "Delete permanently",
  "users.deletePermanentlyConfirm":
    "Permanently delete {email}? This cannot be undone: the user row and its keys are removed from the panel. The audit trail keeps the record — the account cannot be restored.",
  "users.statKeys": "Keys",
  "users.statActive": "Active",
  "users.statOnline": "Online",
  "users.statTraffic": "Traffic",
  "users.keys": "Keys",
  "users.keysHint":
    "Managing the user's keys: disable pauses access reversibly, revoke removes the peer permanently.",
  "users.keyBtn": "Key",
  "users.noUserKeys": "This user has no keys yet",
  "users.keyLastSeenTip": "This key's last handshake",
  "users.online": "Online",
  "users.offline": "Offline",
  "users.rulesOutdatedTip": "Rules updated — the key can be reissued",
  "users.disable": "Disable",
  "users.disableConfirm": "Disable “{label}”?",
  "users.enable": "Enable",
  "users.enableConfirm": "Enable “{label}”?",
  "users.exportConfig": "Export configuration",
  "users.revoke": "Revoke",
  "users.purge":
    "Delete from panel",
  "users.purgeConfirm":
    "Delete the key “{{label}}” from the panel entirely? It is already gone from the node. The row and all of its traffic history disappear — only the audit event will remember it. This cannot be undone.",
  "users.revokeConfirm": "Revoke “{label}” permanently?",

  "users.staleBadge": "{count} stale",
  "users.staleKeyTip": "Stale key",
  "users.staleIdleWhy": "last handshake: {age}",
  "users.staleNeverWhy": "never connected · created {age}",
  "users.keyPurgeAllBtn": "Purge revoked · {count}",
  "users.keyPurgeCleanupBtn": "Revoked · {count}",
  "users.keyPurgeTitle": "Delete revoked keys from the panel",
  "users.keyPurgeDesc":
    "A revoked key already does nothing — its peer is gone from the server. What is left is the row, with its traffic history; this removes it. Subject: {name}.",
  "users.keyPurgeEveryone": "every user",
  "users.keyPurgeWillTitle": "What disappears",
  "users.keyPurgeWill":
    "The key's own record, its traffic history and any pending jobs for it. There is no undo: afterwards only the audit log remembers the key existed.",
  "users.keyPurgeKeepsTitle": "What stays",
  "users.keyPurgeKeeps":
    "The user, their working keys and their limits. The log gains an admin.keys.purge entry carrying the owner, the server, the device name and the dates — so that in a month someone can still answer what this key was.",
  "users.keyPurgeSkipsTitle": "What it will not touch",
  "users.keyPurgeSkips":
    "Only keys in the revoked state. The panel refuses to delete an active or disabled one: its peer may still be alive on the server, and the only way to find it there is the label this very row holds.",
  "users.keyPurgeConfirm": "Delete · {count}",
  "users.keyPurgeBusy": "Deleting…",
  "users.keyPurgeDone": "Keys deleted: {ok}",
  "users.keyPurgeDonePartial": "Deleted: {ok}, failed: {failed}",
  "users.staleCleanupBtn": "Stale ({count})",
  "users.staleTitle": "Revoke stale keys",
  "users.staleDesc":
    "Keys of {name} with no handshake for more than {days} days. Untick any you want left alone.",
  "users.staleWillTitle": "What this does",
  "users.staleWill":
    "Each ticked key is revoked on its own: the peer is deleted from the server, the configuration stops working and the slot on the node is freed. Every revoke is queued separately and written to the audit log.",
  "users.staleKeepsTitle": "What stays",
  "users.staleKeeps":
    "The key row, its traffic history and the audit trail. This is not “Delete from panel”: nothing is erased for good, and the user can issue a new key.",
  "users.staleSkipsTitle": "What it will not touch",
  "users.staleSkips":
    "Keys with a handshake in the last {days} days, new keys younger than {days} days that have not connected yet, and keys in any state other than active or disabled.",
  "users.staleSelectAll": "Tick all",
  "users.staleClearAll": "Untick all",
  "users.staleConfirm": "Revoke {count} keys",
  "users.staleWorking": "Revoking…",
  "users.staleDone": "Revoked {ok} keys",
  "users.staleDonePartial": "Revoked {ok}, failed {failed}",
  "users.internalName": "Internal name",
  "users.internalNameTitle": "Internal name for this key",
  "users.internalNameDesc":
    "An operator's note: who the key is really for, what it replaced, why it exists.",
  "users.internalNamePrivateTitle": "Administrators only",
  "users.internalNamePrivate":
    "A regular user never receives this — not in the panel and not in the server's response, not even on their own key — and it is never part of a configuration. That is what makes it safe to write a real person's name here. An administrator sees it on their own keys and under Users.",
  "users.internalNameFailed": "Could not save the internal name",
  "users.internalNameFor": "Key",
  "users.internalNamePlaceholder": "Kochkina, replaced the key from 04.09",
  "users.internalNameHint": "A short note: who this key is for and why.",
  "users.internalNameCapped": "{max} characters is the limit.",
  "users.internalNameClear": "Clear",
  "users.internalNameEdit": "Edit the internal name",
  "users.internalNameAdd": "Add an internal name",
  "users.newUser": "New user",
  "users.newUserDesc": "The user signs in with their e-mail via Cloudflare Access.",
  "users.email": "E-mail",
  "users.emailPlaceholder": "ivan@company.com",
  "users.nameOptional": "Name (optional)",
  "users.namePlaceholder": "John Smith",
  "users.role": "Role",
  "users.roleHint": "An administrator sees this panel and manages all keys.",
  "users.limitTitle": "Servers and key limits",
  "users.limitDesc": "{email} — available servers and the key limit on each",
  "users.limitMode": "Limit mode",
  "users.limitModeHint":
    "How this user's limit is counted: per server, or as one total across every server. Empty — as in the global policy.",
  "users.limitModeInherit": "As in the global policy ({mode})",
  "users.limitModePerNode": "Per server",
  "users.limitModeGlobal": "Total across all servers",
  "users.limitLabel": "Default limit on every server",
  "users.limitLabelHint": "Empty — the global limit ({value}).",
  "users.limitLabelGlobal": "Total key limit",
  "users.limitLabelGlobalHint":
    "Empty — the global limit ({value}). Counted across every server together.",
  "users.limitPerNodeDormant":
    "While the limit is shared, per-server limits are not applied. They are kept and come back when switched back.",
  "users.limitAllNodes": "All servers available",
  "users.limitAllNodesHint":
    "Turn off to pick servers for this user. While on, the global list applies.",
  "users.limitGlobalNodes": "Globally available: {nodes}",
  "users.limitNoneWord": "no servers",
  "users.limitPerNode": "Servers",
  "users.limitPerNodeHint":
    "The checkbox makes a server available to the user. The number is the key limit on that server; empty means the default limit.",
  "users.limitPerNodeAria": "Key limit on server {node}",
  "users.limitColumnLimit": "Limit",
  "users.limitNoNodesWarning":
    "No server selected — the user cannot create a key.",
  "users.policyTitle": "Individual policies",
  "users.policyDesc": "{email} — overrides global settings",
  "users.customProtocols": "Custom protocol set",
  "users.customProtocolsHint": "Otherwise the user sees the global set ({protocols}).",
  "users.nodesMovedHint":
    "Available servers and per-server limits are configured in “Servers and key limits”.",
  "users.savePolicies": "Save policies",
  "users.keyForTitle": "Key for {email}",
  "users.keyForDesc": "Protocol is selected automatically: {protocol}",
  "users.nodeDisabledSuffix": " (disabled)",
  "users.routeHintAdmin":
    "The profile is embedded in the key. Outside Runet requires an active route list.",
  "users.keyCreatedHint":
    "The key is created on the server — the device connects right after importing the configuration.",
  "users.accessDomainsTitle": "Cloudflare Access domains",
  "users.accessWhoTitle": "Who can sign in.",
  "users.accessWhoSummary":
    "Through Cloudflare: every active panel user (each has their own address rule), anyone with an address on the domains above, and anyone admitted by a rule added directly in the Cloudflare policy — control-api never reads that policy and does not know about those; only the worker sync does, to write changes back. Direct login: the panel's active users, the same domains listed above, and the domains in AUTH_ALLOWED_DOMAINS.",
  "users.accessDomainsPlaceholder": "company.tld or @company.tld",
  "users.accessDomainsHint":
    "The panel keeps these domains in the Access policy. Whether someone can actually authenticate is still up to the identity provider.",
  "users.accessDomainsCount": "Domains in the list: {count}",
  "users.accessDomainsRemoveBtn": "Remove",
  "users.accessDomainRemoveAria": "Remove {value}",
  "users.accessDomainsDisabledTitle": "Cloudflare Access is not configured.",
  "users.accessDomainsDisabledSummary":
    "Until the Account ID, Application ID, Policy ID, and API token are all set, the list below is saved in the panel but never reaches the Access policy — editing is disabled.",
  "users.accessDomainsDisabledHint":
    "Configure Cloudflare Access on the Policies page to make this list take effect.",
  "users.accessDomainsDisabledLink": "Configure on the Policies page",
  "users.accessDomainsBtn": "Access domains",
  "users.accessDomainsDesc":
    "The domains whose addresses the Cloudflare Access policy admits to the panel. The list is kept in the panel; the sync carries it into the policy.",
  "users.accessDomainsEmpty":
    "No domains yet. Through Cloudflare, only the addresses of active panel users get in right now, plus anyone admitted by a rule added in Cloudflare by hand.",
  "users.accessDomainErrEmail":
    "That is an address, not a domain. Add it as a user instead — the “User” button is next to this one.",
  "users.accessDomainErrHostname":
    "That is not a domain name. At least two labels are needed, e.g. company.tld.",
  "users.accessDomainErrDuplicate": "This domain is already in the list.",
  "users.accessDomainErrGeneric": "The panel will not accept this domain.",
  "users.accessDomainRemoveTitle": "Remove {value}?",
  "users.accessDomainRemoveWhat":
    "Once you save, the panel deletes the “emails on {value}” rule from the Cloudflare Access policy. Saving asks the sync to run right away, so the rule goes on its next run.",
  "users.accessDomainRemoveKeepsTitle": "Nobody is disabled, no keys are revoked.",
  "users.accessDomainRemoveKeeps":
    "Every active panel user has their own address rule, and the same request rewrites all of them. Anyone who is in the panel and active keeps their way in, even with an address on this domain.",
  "users.accessDomainRemoveCostTitle": "Who loses their way in.",
  "users.accessDomainRemoveCost":
    "Anyone with an address on {value} and no active panel account: that rule was their only route. Cloudflare will stop them before the login page, and an account will no longer be created for them on first sign-in. To let them back in, add the domain again or add those people as users by address.",
  "users.accessDomainRemoveConfirm": "Remove domain",

  // Admin nodes
    "checks.resetHint":
    "Clear this check's stored results. Nothing is lost: the result IS the schedule, so every node measures it again on the next poll.",
  "checks.resetDone":
    "Results cleared — the nodes will measure the check again on the next poll.",
  "nodes.checks.all": "All checks",
 "checks.scope":
    "Every check runs on every node — the lines under it are what each one answered. There is no such thing as a check for one node.",
  "nodes.checks.title": "Services from this node",
  "nodes.checks.none":
    "This node has not answered any check yet. The usual cause is an agent older than 1.1.5, which does not serve the request.",
  "nodes.ipv6Stub.title": "IPv6 Reject (ULA)",
  "nodes.ipv6Stub.hint":
    "Dedicated ULA subnet with active ICMPv6 Administratively Prohibited instead of silent blackhole for AWG 3.1. Fixes IPv6 stalls on iOS/Android and .conf without affecting desktop vpn:// or dropping IPv4 sessions on toggle.",
  "nodes.ipv6Stub.toggleAria": "Toggle IPv6 Reject (ULA) on this node",
  "nodes.ipv6Stub.enabledToast": "Enabling IPv6 Reject (ULA) queued",
  "nodes.ipv6Stub.disabledToast": "Disabling IPv6 Reject (ULA) queued",
  "nodes.ipv6Stub.state.off": "Off",
  "nodes.ipv6Stub.state.pending": "Applying…",
  "nodes.ipv6Stub.state.active": "Active",
  "nodes.ipv6Stub.state.unsupported": "Unsupported",
  "nodes.ipv6Stub.state.error": "Error",
  "nodes.ipv6Stub.reason.ipv6_forwarding_disabled":
    "AWG 3.1 container lacks IPv6 forwarding sysctls (update compose.yaml on the node)",
  "nodes.ipv6Stub.reason.agent_unsupported":
    "Node-agent predates this feature — update node-agent",
  "nodes.ipv6Stub.reason.awg3_unavailable":
    "AWG 3.1 container is unavailable on this node",
  "nodes.ipv6Stub.reason.stub_route_missing":
    "prohibit 2000::/3 route is missing in the container — toggle to reapply",
  "nodes.ipv6Stub.reason.stub_route_present":
    "prohibit 2000::/3 route is still present in the container — toggle to clear",
 "checks.title": "Service checks",
  "checks.cliHint":
    "The rule set is open, so checks are created and edited from the CLI: check-create, check-set. Here you can enable, run, change the period, and read what the nodes say.",
  "checks.empty": "No checks yet.",
  "checks.everyLabel": "every",
  "checks.minutes": "min",
  "checks.intervalAria": "Check period in minutes",
  "checks.intervalRange": "1-1440 min",
  "checks.run": "Run",
  "checks.runQueued":
    "Marked due: the nodes will run it on their next poll.",
  "checks.noResults": "No results yet.",
  "checks.deleteConfirm":
    "Delete the check “{name}” and every node's result for it?",
  "checks.loadFailed": "Failed to load the checks",
  "checks.actionFailed": "The action failed",
  "checks.state.works": "Works",
  "checks.state.unavailable": "Unavailable",
  "checks.state.unknown": "Unknown",
  "reachability.title": "Checks from {label}",
  "reachability.titleNone": "External reachability",
  "reachability.direct": "Direct path",
  "reachability.directMode": "Probe node directly when bridged",
  "reachability.stealthMode": "Stealth probe mode",
  "reachability.bridges": "Bridges",
  "reachability.bridgeAgent": "Bridge agent",
  "reachability.externalProbe": "External probe",
  "reachability.routeObservation": "frpc connections observed by the bridge",
  "reachability.bridgeAlerts": "Reachability alerts",
  "reachability.bridgeSwitchAria": "Reachability alerts for {name}",
  "reachability.scope":
    "An external probe tests VPN connectivity through a real tunnel. For nodes with an active bridge, it tests the bridged route by default.",
  "reachability.notConfigured":
    "No probe is set up. It is registered from the CLI: probe-set (see docs/REACHABILITY-PROBE.md).",
  "reachability.lastResult": "Last result: {time}",
  "reachability.stale": "Stale",
  "reachability.lastError": "Last error ({time}): {error}",
  "reachability.runInFlight": "Run in progress",
  "reachability.runRequested": "Run requested",
  "reachability.probeDisabled": "Probe off",
  "reachability.run": "Run now",
  "reachability.runQueued":
    "Run requested: the worker hands it to the probe on its next tick.",
  "reachability.actionFailed": "The action failed",
  "reachability.loadFailed": "Failed to load the external check results",
  "reachability.empty": "No nodes yet.",
  "reachability.status.ok": "Available",
  "reachability.status.failed": "Unavailable",
  "reachability.status.error": "Unknown",
  "reachability.status.none": "No data",
  "reachability.checkedAt": "Checked: {time}",
  "reachability.failingSince": "Failing since {time}",
  "reachability.incident": "Incident open",
  "reachability.nodeDisabled": "Node disabled",
  "reachability.endpointDisabled": "Address disabled",
  "reachability.excluded": "Not tested",
  "reachability.switchAria": "Test {name} from the probe",
  "reachability.endpointSwitchAria": "Test address {name} from the probe",
  "reachability.level.ok": "ok",
  "reachability.level.fail": "fail",
  "reachability.level.none": "—",
  "reachability.download": "HTTPS download",
  "reachability.egress": "egress {ip}",
  "reachability.keyState": "service key: {state}",
  "reachability.noProtocols": "No per-protocol results yet.",
  "nodes.metrics.title": "Host metrics",
  "nodes.metrics.never": "This node has not answered yet — no metrics.",
  "nodes.agentVersion": "Agent",
  "nodes.agentVersionHint":
    "The node-agent version this node reported on the last poll. A dash means it has not been polled yet, or its agent predates 1.1.14 and does not report one.",
  "nodes.egressDaemon": "Egress daemon",
  "nodes.egressDaemonHint":
    "Host amnezia-egressd service controlled by node-agent over a Unix socket and updated alongside it with zero tunnel drop.",
  "nodes.egressDaemonVersionMismatch":
    "egressd version differs from agent version — update the node agent",
  "nodes.metrics.ram": "Memory",
  "nodes.metrics.swap": "Swap",
  "nodes.metrics.disk": "Disk",
  "nodes.metrics.free": "free",
  "nodes.metrics.load": "Load / cores",
  "nodes.metrics.cpu": "CPU",
  "nodes.metrics.cpuTotal": "CPU {value}%",
  "nodes.metrics.cpuCore": "core {index}: {value}%",
  "nodes.metrics.cpuIowait": "iowait {value}%",
  "nodes.metrics.cpuSteal": "steal {value}%",
  "nodes.metrics.cpuLoad": "load {load}",
  "nodes.metrics.pids": "Agent tasks",
  "nodes.metrics.awg3": "AWG 3.1",
  "nodes.metrics.awg2": "AWG 2.0",
  "nodes.metrics.up": "up",
  "nodes.metrics.down": "down",
  "nodes.metrics.agentLatency": "Agent latency",
  "nodes.metrics.lastHandshake": "Last handshake",
  "nodes.metrics.handshakeAgo": "{minutes} min ago",
  "nodes.metrics.handshakeNever": "never",
  "gpolicy.showNodeStatus": "Show service status",
  "gpolicy.showNodeStatusHint":
    "Beside each server a user sees a service name and one of three words: works, unavailable, unknown. No address, no details.",
  "nodes.cap.peerLifecycle": "Keys",
  "nodes.cap.telemetry": "Telemetry",
  "nodes.cap.backup": "Backup",
  "nodes.enabled": "Node enabled",
  "nodes.disabled": "Node disabled",
  "nodes.changeFailed": "Failed to change",
  "nodes.deleteConfirm": "Delete node “{name}”? This cannot be undone.",
  "nodes.deleted": "Node deleted",
  "nodes.deleteFailed": "Failed to delete the node",
  "nodes.deleteTitle": "Delete node “{name}”",
  "nodes.deleteWithKeys":
    "Deleting the node also permanently deletes every key issued on it. This cannot be undone.",
  "nodes.deleteImpact":
    "{keys} key(s) will be destroyed, revoked ones included. {users} user(s) affected.",
  "nodes.deleteImpactStates": "Of those: {active} active, {other} other.",
  "nodes.deletePeersTitle": "Peers keep working on the server",
  "nodes.deletePeersBody":
    "The panel only removes the keys from its own database — it can no longer reach a node it is deleting. The peer configurations stay in the AmneziaWG containers on the server itself: while that server keeps running, those configurations keep working until it is shut down or wiped by hand.",
  "nodes.deleteTypeName": "Type the node's internal name to confirm",
  "nodes.deleteTypeNameHint": "Exactly: {name}",
  "nodes.deleteAction": "Delete node",
  "nodes.deleteActionKeys": "Delete node and keys",
  "nodes.deleting": "Deleting…",
  "nodes.deletedWithKeys":
    "Node “{name}” deleted. {keys} key(s) removed, {users} user(s) affected.",
  "nodes.titleHint":
    "A node is a server running node-agent where VPN keys are created. The panel manages them via a secure API.",
  "nodes.summary": "{total} servers · {enabled} enabled",
  "nodes.addNode": "Add node",
  "nodes.empty": "No nodes yet",
  "nodes.emptyHint": "Add a server with node-agent to start issuing keys.",
  "nodes.commError": "Connection error",
  "nodes.working": "Running",
  "nodes.stopped": "Disabled",
  "nodes.toggleOff": "Disable node",
  "nodes.toggleOn": "Enable node",
  "nodes.toggleOffTip": "Stop accepting new keys",
  "nodes.toggleOnTip": "Enable node",
  "nodes.protoActive": "Active",
  "nodes.protoSupported": "Supported but disabled",
      "nodes.capacityChange": "Capacity",
    "nodes.capacityTip": "How many peers the node itself accepts. Changed on the node, not only in the panel.",
    "nodes.capacityTitle": "Capacity of {{name}}",
    "nodes.capacityBody": "The node rewrites its own .env and recreates only its agent. No tunnel drops and no peer is lost.",
    "nodes.capacityPeers": "Peers",
    "nodes.capacityRange": "1 to 500. Above 500 is an unvalidated configuration and is set on the node by hand.",
    "nodes.capacityNoDowntime": "Only the node-agent is recreated. The AWG containers are left alone, so existing connections keep working. If the agent does not come back healthy, the node restores the previous value itself.",
    "nodes.capacityLastFailure": "The last attempt failed: {{message}}",
    "nodes.capacityConfirm": "Apply",
    "nodes.capacityBusy": "Sending…",
    "nodes.capacityQueued": "Capacity change for {{name}} requested",
    "nodes.capacityFailed": "Could not request the capacity change",
"nodes.capacity": "Capacity",
  "nodes.traffic": "Traffic",
  "nodes.healthCheck": "Health check:",
  "nodes.sync": "Sync:",
  "nodes.reconcile": "Reconcile",
  "nodes.agentUpdate": "Update agent",
  "nodes.agentUpdateTip": "Install agent {version} (and bundled amnezia-egressd). No tunnel drops: AWG containers are untouched",
  "nodes.agentUpdateUnresolved": "The panel has not resolved a published agent image yet",
  "nodes.agentUpdateTitle": "Update the agent on \u201c{name}\u201d",
  "nodes.agentUpdateBody": "The node pulls this image, recreates its agent container, and updates (or bootstraps) the bundled host amnezia-egressd daemon from the same release. It installs exactly the digest shown here.",
  "nodes.agentUpdateRunning": "Running",
  "nodes.agentUpdateDaemon": "Egress daemon",
  "nodes.agentUpdateDaemonMissing": "unavailable (will attempt bootstrap on update)",
  "nodes.agentUpdateInstall": "Install",
  "nodes.agentUpdateVersion": "Version",
  "nodes.agentUpdateUnknown": "unknown",
  "nodes.agentUpdateNoDowntime": "The AWG containers are left alone, so no connection drops. If either the new agent or egressd fails its health check, the node rolls both back to the previous release.",
  "nodes.agentUpdateConfirm": "Update",
  "nodes.agentUpdateBusy": "Sending\u2026",
  "nodes.agentUpdateQueued": "Agent update requested on \u201c{name}\u201d",
  "nodes.agentUpdateFailed": "Could not request the update",
  "nodes.agentUpdateLog": "Update log",
  "nodes.agentUpdateImage": "Image",
  "nodes.agentUpdateNodeSaid": "The node said",
  "nodes.agentUpdateOutput": "Output",
  "nodes.agentUpdate.requested": "Agent update requested",
  "nodes.agentUpdate.running": "The agent is updating",
  "nodes.agentUpdate.succeeded": "Agent updated",
  "nodes.agentUpdate.failed": "The agent update failed",
  "nodes.edit": "Edit",
  "nodes.deleteAria": "Delete node",
  "nodes.deleteTip": "Delete the node — it has no keys",
  "nodes.deleteTipKeys": "Delete the node together with all its keys ({keys})",
  "nodes.added": "Node added",
  "nodes.addFailed": "Failed to add the node",
  "nodes.createTitle": "Add VPN node",
  "nodes.createDesc": "The API key is stored encrypted and never shown again.",
  "nodes.updated": "Node updated",
  "nodes.updateFailed": "Failed to update the node",
  "nodes.editTitle": "Edit node",
  "nodes.editDesc": "Leave the API key empty to keep the current one.",
  "nodes.enabledToggle": "Node enabled",
  "nodes.internalName": "Internal name",
  "nodes.internalNameHint": "Visible to admins only",
  "nodes.publicName": "Name for users",
  "nodes.endpoints": "Connection addresses",
  "nodes.addEndpoint": "Add IP",
  "nodes.endpointIpv4": "Public IPv4",
  "nodes.endpointNamePlaceholder": "Address name",
  "nodes.endpointPrimary": "Primary",
  "nodes.endpointDisabled": "Disabled",
  "nodes.editEndpoint": "Rename address {name}",
  "nodes.endpointToggleOff": "Disable address {name}",
  "nodes.endpointToggleOn": "Enable address {name}",
  "nodes.endpointToggleOffTip": "Hide this IP from users and stop issuing new keys on it",
  "nodes.endpointToggleOnTip": "Allow users to connect via this IP",
  "nodes.endpointLastEnabledHint": "Cannot disable the only active address on this node",
  "nodes.endpointProbeOk": "Probe: available",
  "nodes.endpointProbeBlocked": "Probe: unavailable",
  "nodes.endpointProbeUnknown": "Probe: no data",
  "nodes.publicNameHint":
    "How users see this server. Empty falls back to the internal name.",
  "nodes.publicNamePlaceholder": "e.g. Netherlands",
  "nodes.seenAs": "Users see: {name}",
  "nodes.publicAddress": "Public address",
  "nodes.publicAddressHint":
    "The address clients connect to (the node's SERVER_PUBLIC_HOST). The panel resolves the IP itself; if it cannot, the last known one is shown.",
  "nodes.publicAddressUnknown": "Not reported by the node yet",
  "nodes.publicAddressUnknownHint":
    "The node-agent on this node does not report publicHost — update its image.",
  "nodes.publicIpResolvedAt": "IP resolved {when}",
  "nodes.publicIpUnresolved": "IP not resolved",
  "nodes.publicIpUnresolvedHint":
    "The panel could not resolve this name to an IP at the last poll.",
  "nodes.agentAddr": "Node-agent address",
  "nodes.agentHint":
    "URL of the amnezia-api agent on the server: a direct https://SERVER:PORT or http://host.docker.internal:4001 over an SSH tunnel",
  "nodes.apiKeyRequired": "API key (at least 32 characters)",
  "nodes.apiKeyNew": "New API key",
  "nodes.apiKeyNewHint": "Leave empty to keep the current key",
  "nodes.protocols": "Node protocols",
  "nodes.protocolsHint": "Which protocols the node offers to users",
  "nodes.peerLimit": "Peer limit",

  // Admin policy
  "gpolicy.allowKeyCreation": "Key creation",
  "gpolicy.allowNodeSelection": "VPN node selection",
  "gpolicy.useBridge": "Use bridge for users",
  "gpolicy.allowRouteProfileSelection": "Routing profile selection",
  "gpolicy.allowCustomRoutes": "User custom routes",
  "gpolicy.allowConfigRedownload": "Configuration re-download",
  "gpolicy.allowQrDownload": "QR code display",
  "gpolicy.allowConfDownload": ".conf file download",
  "gpolicy.allowSelfRevoke": "Self-revocation of keys",
  "gpolicy.autoPurgeOffboardedUsers": "Automatically delete offboarded accounts",
  "gpolicy.showPublicKey": "Show public key",
  "gpolicy.showLastUsed": "Show last activity date",
  "gpolicy.showTraffic": "Show traffic volume",
  "gpolicy.showNodeAddress": "Show server address",
  "gpolicy.showInstallReminder": "Remind users to install the app",
  "gpolicy.showUpdateNotice": "Make users sign before handing over a key",
  "gpolicy.allowKeyCreationHint":
    "The user can create new keys for their own devices.",
  "gpolicy.allowNodeSelectionHint":
    "The user can choose which server (node) a key is created on.",
  "gpolicy.useBridgeHint":
    "Sets the default for addresses that follow policy. When enabled, configs use the selected node's active bridge.",
  "gpolicy.allowRouteProfileSelectionHint":
    "The user can choose between the All traffic and Outside Runet profiles.",
  "gpolicy.allowCustomRoutesHint":
    "The user can add their own domains and IPs to their profile's list.",
  "gpolicy.allowConfigRedownloadHint":
    "The user can re-download the config of an already-created key.",
  "gpolicy.allowQrDownloadHint":
    "The user can get a QR code for quick connection.",
  "gpolicy.allowConfDownloadHint": "The user can download a key's .conf file.",
  "gpolicy.allowSelfRevokeHint":
    "The user can revoke (delete) their own keys.",
  "gpolicy.autoPurgeOffboardedUsersHint":
    "When on, the panel itself permanently deletes a disabled account (and its revoked keys) once the retention window below has passed. Off by default: deleting an account is irreversible, so the panel must not do it on its own until an admin explicitly allows it. An account can still be deleted deliberately at any time from the CLI (offboarded-purge), regardless of this switch.",
  "gpolicy.showPublicKeyHint":
    "Show the device's public key on the key card.",
  "gpolicy.showLastUsedHint": "Show when the key was last used.",
  "gpolicy.showTrafficHint":
    "Show traffic volume (received/sent) per key.",
  "gpolicy.showNodeAddressHint":
    "Users see the address (IP or domain) of every server available to them. Off by default: the address is already in their config, but showing it in the panel is an admin's decision.",
  "gpolicy.showInstallReminderHint":
    "After their first key a regular user is shown a dialog once: install AmneziaVPN, or update it, or the key will not work. Administrators never see it. On by default — switch it off only if your users get the client some other way.",
  "gpolicy.showUpdateNoticeHint":
    "The first two times a regular user reaches for a finished key — the QR, the clipboard, either config file — the panel shows a poster about updating the app and asks for a signature. After that it stays quiet. Administrators never see it. On by default: an older client cannot read the key and says nothing about it.",
  "gpolicy.keyLimitMode": "One limit shared by every server",
  "gpolicy.keyLimitModeHint":
    "On — the limit is counted across every server together. Off — separately on each server. Per-server limits are kept but not applied meanwhile. A single user's mode is set in \"Limits and servers\".",
  "policy.title": "Global portal policy",
  "policy.keyLimit": "Key limit per node",
  "policy.keyLimitHint":
    "How many keys a user gets per node by default. Individual users can have this overridden.",
  "policy.keyLimitGlobal": "Total key limit",
  "policy.keyLimitGlobalHint":
    "How many keys a user gets in total across every server by default. Individual users can have this overridden.",
  "policy.retention": "History retention (days)",
  "policy.retentionHint":
    "How many days of daily traffic history to keep; older rows are pruned.",
  "policy.cfAccountIdHint":
    "Cloudflare account ID (Zero Trust → Settings → General).",
  "policy.cfAppIdHint": "ID of the Access application that guards the panel login.",
  "policy.cfPolicyIdHint":
    "ID of the allow policy whose email list is synced with the panel's active users.",
  "policy.cfTokenHint":
    "Cloudflare API token with Access: Apps and Policies — Edit. Stored encrypted; only a placeholder is shown, and entering a value replaces it.",
  "policy.defaultProtocols": "Default protocols",
  "policy.defaultProtocolsHint":
    "Which protocols are offered to everyone when creating a key. Only AWG 3.1 is used now; AWG 2.0 can be re-enabled here, on a specific node, or for an individual user.",
  "policy.availableNodes": "Available nodes & addresses",
  "policy.availableNodesHint":
    "Which servers and IP addresses users can create keys on. Individual users can be assigned their own set in their limits.",
  "policy.nodeOrder": "Server order",
  "policy.nodeOrderHint":
    "The order users see servers in — on the dashboard and when creating a key. Recommended servers always sit at the top of the list: tick one and it rises into that block on its own, while every other row keeps the state it had. Untick it and it drops just below the block. The badge widens nothing: a server a user may not use stays hidden from them even when it is recommended.",
  "policy.recommendToggle": "Recommend (raises the server to the top)",
  "policy.recommendedSummary": "Recommended: the first {count} of {total}",
  "policy.moveUp": "Move up",
  "policy.moveDown": "Move down",
  "policy.dragHint":
    "Drag a row to reorder it; the arrows do the same from a keyboard or a phone.",
  "policy.employeePerms": "Employee permissions",
  "policy.telemetryDisplay": "Telemetry display",
  "policy.accountDeletion": "Deleting offboarded accounts",
  "policy.cfAccessHint":
    "For two-way user synchronization with Access. The API token is stored encrypted and never shown — it can only be replaced. See docs/CLOUDFLARE-ACCESS.md.",
  "policy.cfAccessDomainsPointer":
    "The domains admitted by Access are managed on the Users page.",
  "policy.cfToken": "API token (Access: Apps and Policies — Edit)",
  "policy.cfTokenSet": "•••••••••• — set, enter a new one to replace",
  "policy.cfTokenPlaceholder": "Paste the token",
  "policy.saveGlobal": "Save global policies",
  "common.saving": "Saving…",

  // Admin audit
  "audit.subtitle": "Action history · {count} records",
  "audit.searchPlaceholder": "Search events…",
  "audit.empty": "The log is empty",
  "audit.system": "System",
  "audit.deletedUser": "deleted",
  "audit.scopeLabel": "Who",
  "audit.scope.all": "All",
  "audit.scope.people": "People",
  "audit.scope.system": "System",
  "audit.categoryLabel": "About",
  "audit.cat.all": "All",
  "audit.cat.keys": "Keys",
  "audit.cat.users": "Users",
  "audit.cat.nodes": "Servers",
  "audit.cat.policy": "Policy",
  "audit.cat.rules": "Rules",
  "audit.cat.access": "Access",
  "audit.cat.checks": "Checks",
  "audit.cat.quota": "Quotas",
  "audit.cat.other": "Other",
  "audit.clearFilters": "Clear filters · {count} shown",
  "audit.verb.create": "added",
  "audit.verb.create-key": "created a key",
  "audit.verb.disable": "disabled",
  "audit.verb.enable": "enabled",
  "audit.verb.revoke": "revoked",
  "audit.verb.offboard": "disabled a user",
  "audit.verb.reinstate": "restored a user",
  "audit.verb.set-limit": "changed the limit",
  "audit.verb.set-policy": "changed policies",
  "audit.verb.set-role": "changed the role",
  "audit.verb.reconcile": "synchronized",
  "audit.verb.update": "updated",
  "audit.verb.activate": "activated",
  "audit.verb.seed": "loaded lists",
  "audit.verb.approve": "approved a request",
  "audit.verb.reject": "rejected a request",
  "audit.res.users": "user",
  "audit.res.keys": "key",
  "audit.res.nodes": "node",
  "audit.res.quota-requests": "limit request",
  "audit.res.portal-policy": "global policies",
  "audit.res.rules": "routing rules",
  "audit.exact.vpn_key.create_requested": "requested key creation",
  "audit.exact.vpn_key.revoke_requested": "requested key revocation",
  "audit.exact.vpn_key.rotate_requested": "requested key reissue",
  "audit.exact.vpn_key.renamed": "renamed a key",
  "audit.exact.vpn_key.config_set": "updated key parameters",
  "audit.exact.vpn_key.config_profile_refreshed": "refreshed the key config",
  "audit.exact.vpn_key.private_config_viewed": "viewed a private config",
  "audit.exact.reachability.key_created": "created a probe check key",
  "audit.exact.reachability.key_revoked": "revoked a probe check key",
  "audit.exact.node.created": "added a node",
  "audit.exact.node.updated": "updated a node",
  "audit.exact.node.deleted": "deleted a node",
  "audit.exact.node.reconcile": "synchronized a node",
  "audit.exact.quota_request.created": "created a limit request",
  "audit.exact.user.access_revoked": "deactivated — Cloudflare access revoked",
  "audit.exact.access.sync_aborted":
    "sync stopped without disabling anyone — over the limit",
  "audit.exact.user.deleted": "deleted (after keys revoked)",
  "audit.exact.admin.users.create": "added a user",
  "audit.exact.admin.users.create-key": "created a key for a user",
  "audit.exact.admin.keys.purge": "purged a revoked key record",
  "audit.exact.admin.keys.set-internal-name": "updated a key note",
  "audit.exact.admin.portal-policy.update": "updated global policies",
  "audit.exact.admin.rules.activate": "activated routing rules",
  "audit.exact.admin.rules.follow": "re-enabled automatic rule publishing",
  "audit.exact.admin.rules.refresh": "triggered a rule refresh check",
  "audit.exact.admin.rules.import": "imported routing rules",
  "audit.exact.admin.rules.notify": "announced an important rule update",
  "audit.exact.admin.nodes.reconcile": "synchronized a node",
  "audit.exact.admin.nodes.agent-update": "requested a node agent update",
  "audit.exact.node.agent-update.requested": "delivered an agent update request to a node",
  "audit.serverFilter": "Server",
  "audit.allServers": "All servers",
  "audit.ownerLabel": "Owner: {owner}",
  "audit.meta.owner": "Owner",
  "audit.meta.user": "User",
  "audit.meta.server": "Server",
  "audit.meta.servers": "Servers",
  "audit.meta.protocol": "Protocol",
  "audit.meta.profile": "Profile",
  "audit.meta.device": "Device",
  "audit.meta.keysQueuedForRevoke": "Keys queued for revoke",
  "audit.meta.revokedKeys": "Revoked keys",
  "audit.meta.affectedKeys": "Affected keys",
  "audit.meta.reissued": "Reissued",
  "audit.meta.revision": "Revision",
  "audit.meta.version": "Version",
  "audit.meta.pinned": "Pinned",
  "audit.meta.hasNote": "With note",
  "audit.meta.bridgeMode": "Bridge",
  "audit.meta.fields": "Fields",
  "audit.meta.yes": "yes",
  "audit.meta.no": "no",
  "audit.target.vpn_key": "key",
  "audit.target.user": "user",
  "audit.target.node": "node",
  "audit.target.portal_policy": "policies",
  "audit.target.route_rule": "rules",
  "audit.target.rule_version": "rules",
  "audit.target.quota_request": "request",
  "audit.target.access_policy": "access policy",

  // Admin rules
  "rules.status.active": "Active",
  "rules.status.superseded": "Superseded",
  "rules.status.quarantined": "Quarantined",
  "rules.title": "Routing rules",
  "rules.autoUpdate":
    "Lists refresh automatically every 6 hours from the configured sources (RULE_FEEDS).",
  "rules.colProfile": "Profile",
  "rules.colVersion": "Version",
  "rules.colSubnets": "Subnets / Domains",
  "rules.colStatus": "Status",
  "rules.colPublished": "Published",
  "rules.cidrDomains": "CIDR: {cidr} · Domains: {domains}",
  "rules.notActive": "Not active",
  "rules.viewAria": "View rules",
  "rules.viewTitle": "View and compare",
  "rules.activate": "Activate",
  "rules.empty": "No rule versions loaded yet.",
  "rules.refresh": "Check for updates",
  "rules.refreshQueued": "Queued…",
  "rules.refreshRunning": "Checking…",
  "rules.refreshUnchanged": "Checked, nothing new",
  "rules.refreshUpdated": "A new list version was loaded",
  "rules.refreshFailed": "The update check failed",
  "rules.refreshFailedWith": "The update check failed: {error}",
  "rules.refreshTimeout":
    "The check is taking longer than usual — reload the page a bit later",
  // Source attribution, per-profile grouping and the pin
  "rules.colSource": "Source",
  "rules.colFetched": "Fetched",
  "rules.sourcesLabel": "Sources",
  "rules.sourcesNone": "no source recorded",
  "rules.versionCount": "{count} versions",
  "rules.autoPublish": "A new version is published automatically",
  "rules.pinned": "Pinned",
  "rules.pinnedNote":
    "This version was chosen by hand. The lists keep downloading, but no new version is published until the pin is released.",
  "rules.newerFetched":
    "A newer version has been fetched — it is not published, because the active version is pinned.",
  "rules.follow": "Follow the feed again",
  "rules.followTitle":
    "Release the pin: the next fetched version becomes active again",
  "rules.activateTitle": "Make active and pin it to this profile",
  "rules.notify": "Important update",
  "rules.notifyTitle":
    "Show users on this profile a one-time prompt to update their key",
  "rules.notified": "Important",
  "rules.notifiedAlready": "Important update already announced for this version",
  "rules.notifyDialogTitle": "Important update for “{profile}”",
  "rules.notifyDialogDesc":
    "Owners of active keys on this profile (currently needing update: {count}) will see a one-time prominent prompt until they copy or download the updated config.",
  "rules.notifyVersionLine": "Active version: {version}",
  "rules.notifyNoteLabel": "What changed (optional)",
  "rules.notifyNotePlaceholder":
    "e.g. Added a new service and fixed site access",
  "rules.notifyConfirm": "Notify users",
  "rules.profileEmpty": "No versions fetched for this profile yet.",

  // Admin global routes
  "groutes.title": "Global routes",
  "groutes.subtitle":
    "Shared address additions and exclusions on top of the fetched lists — applied to every user.",
  "groutes.hint":
    "Entries take effect on the next config export. Exclusions are removed first, then the global additions are merged in, and the user's own routes are applied last.",
  "groutes.count": "{count} total",
  "groutes.expand": "Open",
  "groutes.collapse": "Collapse",
  "groutes.unsaved": "Unsaved changes",
  "groutes.add": "Add routes",
  "groutes.addHint":
    "Extra addresses and subnets merged into the selected profile's list for every user. A profile takes addresses only, not site names.",
  "groutes.exclude": "Exclude from the fetched lists",
  "groutes.excludeHint":
    "Addresses and subnets stripped from the list before it is handed out. If a user adds the same entry to their own routes it comes back — personal routes win.",
  "groutes.save": "Save routes",

  // Rule preview dialog
  "rpd.loadFailed": "Failed to load",
  "rpd.compareFailed": "Failed to compare versions",
  "rpd.title": "Rules: {profile}",
  "rpd.version": "Version",
  "rpd.cidrBadge": "CIDR: {count}",
  "rpd.domainsBadge": "Domains: {count}",
  "rpd.compareActive": "Compare with the active version",
  "rpd.showDiff": "Show differences",
  "rpd.cidrTitle": "CIDR",
  "rpd.domains": "Domains",
  "rpd.subnetsCidr": "Subnets (CIDR)",

  // Admin config export dialog
  "acfg.title": "Export configuration",
  "acfg.warning":
    "Viewing other people's configs is recorded in the audit log with your identifier.",
  "acfg.confirmLabel": "I confirm the operational need for this export",
  "acfg.fetchFailed": "Failed to fetch the configuration",
  "acfg.copied": "Copied",

  // Background periods (admin -> policy)
  "periods.title": "Background periods",
  "periods.hint":
    "How often the panel talks to your servers and keeps its own tables in order. An empty field means the default: the worker decides it, from its environment where a variable is set and from the built-in value otherwise. A number set here wins over both.",
  "periods.latency":
    "No container restart is needed, and the change is not instant either: a loop finishes the wait it had already started, so a new period applies from the next cycle - at most one old period away.",
  "periods.placeholder": "default {value} {unit}",
  "periods.range": "{min}-{max} {unit}",
  "periods.unitSec": "s",
  "periods.unitDays": "days",
  "periods.telemetryPollSec": "Server-status poll",
  "periods.telemetryPollSecHint":
    "How often the panel polls each server for its status, load, peer list and any service checks that are due. The requests are not the binding cost: an active key re-handshakes about every two minutes, so nearly every poll writes it a peer history row. The poll period is therefore the growth rate of that table, and database maintenance loads a whole retention window of it into the worker's memory at once. Hence the 30-second floor.",
  "periods.nodeMetricsSampleSec": "Host-metrics history row",
  "periods.nodeMetricsSampleSecHint":
    "How often a poll keeps a host-metrics history row. It cannot be shorter than the poll period: only a poll writes a row, so a shorter setting would keep no extra history.",
  "periods.nodeMetricsRetentionDays": "Host-metrics retention",
  "periods.nodeMetricsRetentionDaysHint":
    "How many days host-metrics history rows are kept. One row per server per sample period.",
  "periods.peerSampleSec": "Peer history row",
  "periods.peerSampleSecHint":
    "The floor for a peer whose state has not changed; a peer that moved is always recorded. One row per key, so this table grows with the number of keys rather than servers. Like the metrics history it cannot be shorter than the poll period: only a poll writes a row.",
  "periods.maintenanceIntervalSec": "Database maintenance",
  "periods.maintenanceIntervalSecHint":
    "Traffic roll-ups and pruning. Every run loads the whole retention window of peer history into the worker's memory, which is capped at 160 MB, so the cost is memory rather than CPU: the floor is one hour, the period this task always ran on.",
  "periods.agentReleaseRefreshSec": "Node-agent release check",
  "periods.agentReleaseRefreshSecHint":
    "How often the panel re-resolves the node-agent image it offers servers. Every run is three requests to ghcr.io: a pull token, the tag list, and the manifest of the tag it picked.",
  "periods.ruleFetchIntervalSec": "Route-rule feed download",
  "periods.ruleFetchIntervalSecHint":
    "How often the external route feeds are downloaded. The feeds themselves publish daily at best.",
  "periods.accessReconcileSec": "Cloudflare Access reconcile",
  "periods.accessReconcileSecHint":
    "The timer for a full reconcile of the access list with Cloudflare. A user change in the panel already triggers one immediately, so a faster timer only adds API calls.",
  "periods.offboardedUserRetentionDays": "Disabled-account retention",
  "periods.offboardedUserRetentionDaysHint":
    "How many days a disabled account is kept before it is permanently deleted along with its revoked keys, counted from when it was disabled. An account with no such timestamp (disabled before this setting existed) is never deleted, regardless of this window.",
  "periods.completedJobRetentionDays": "Completed-job retention",
  "periods.completedJobRetentionDaysHint":
    "How many days a completed job-queue row is kept before it is deleted. A failed, pending or processing row is never touched by this window, and neither are the rules.refresh / access.sync status rows.",

  // Bridges
  "nodes.section":
    "Nodes",
  "bridge.title":
    "Bridges",
  "bridge.summary":
    "{total} total · {online} online",
  "bridge.routeUnknown":
    "Data unavailable",
  "bridge.add":
    "Add bridge",
  "bridge.addDesc":
    "Register the bridge host by its public IPv4 address. Host setup commands appear on its card.",
  "bridge.added":
    "Bridge added",
  "bridge.empty":
    "No bridges yet",
  "bridge.emptyHint":
    "Add a bridge to route a node through a public host.",
  "bridge.loadFailed":
    "Could not load bridge data",
  "bridge.loading":
    "Loading…",
  "bridge.rename":
    "Rename",
  "bridge.renamed":
    "Bridge renamed",
  "bridge.delete":
    "Delete",
  "bridge.deleted":
    "Bridge deleted",
  "bridge.deleteTitle":
    "Delete bridge “{name}”?",
  "bridge.deleteDesc":
    "The registration is removed. A bridge that still holds routes cannot be deleted: release them first.",
  "bridge.publicIpv4":
    "Public IPv4",
  "bridge.panelDnsIpv4":
    "IP for panel DNS",
  "bridge.panelDnsIpv4Hint":
    "Use this IPv4 in the panel domain’s A record after setting up HTTPS forwarding on the bridge.",
  "bridge.panelDns.state.active":
    "DNS active",
  "bridge.panelDns.state.https_unreachable":
    "HTTPS unreachable",
  "bridge.panelDns.state.dns_mismatch":
    "DNS mismatch",
  "bridge.panelDns.state.unconfigured":
    "DNS inactive",
  "bridge.panelDns.activeHint":
    "Domain {hostname} resolves to this bridge and serves the panel over HTTPS.",
  "bridge.panelDns.unreachableHint":
    "A record for {hostname} points to this bridge, but HTTPS on port 443 is not responding.",
  "bridge.panelDns.mismatchHint":
    "A record for {hostname} does not resolve to this bridge’s IPv4.",
  "bridge.panelDnsHostname":
    "Panel domain on this bridge (optional)",
  "bridge.panelDnsHostnamePlaceholder":
    "bridge.example.com",
  "bridge.panelDoor.modeLabel":
    "Panel door routing mode",
  "bridge.panelDoor.mode.direct":
    "Direct (bridge -> panel:443)",
  "bridge.panelDoor.mode.tunnel":
    "Tunnel only (panel -> bridge)",
  "bridge.panelDoor.mode.auto":
    "Auto (tunnel + direct backup)",
  "bridge.panelDoor.localPort":
    "Bridge loopback port",
  "bridge.panelDoor.setupTitle":
    "Panel door reverse tunnel",
  "bridge.panelDoor.tunnelCmdLabel":
    "1. Run on the panel host (creates isolated panel-door-bridge unit)",
  "bridge.panelDoor.haproxySnippetLabel":
    "2. Update backend panel_host in /etc/haproxy/haproxy.cfg on the bridge",
  "bridge.panelDoor.setupHint":
    "The panel initiates a loopback-only reverse SSH tunnel to the bridge, keeping the panel door reachable even when bridge egress is blocked.",
  "bridge.advanced":
    "Advanced settings",
  "bridge.controlPort":
    "Control TCP port",
  "bridge.udpStart":
    "UDP pool start",
  "bridge.udpEnd":
    "UDP pool end",
  "bridge.udpRange":
    "UDP pool",
  "bridge.routesFit":
    "This pool fits {count} route(s), one UDP port each.",
  "bridge.ports":
    "Ports",
  "bridge.portsUsed":
    "{used} of {total} used · {free} free",
  "bridge.metrics.freeMemory": "Free memory",
  "bridge.metrics.unavailable": "No recent metrics for this host",
  "bridge.metrics.trafficToday": "FRP traffic today",
  "bridge.metrics.trafficIn": "Incoming",
  "bridge.metrics.trafficOut": "Outgoing",
  "bridge.tls.unconfigured": "Bridge TLS monitoring is not configured",
  "bridge.tls.config": "Bridge TLS monitoring configuration is invalid",
  "bridge.tls.expired": "Certificate expired (bridge TLS)",
  "bridge.tls.not_yet_valid": "Bridge TLS certificate is not yet valid",
  "bridge.tls.wrong_ip": "Bridge IP does not match the TLS certificate",
  "bridge.tls.untrusted": "Bridge TLS certificate did not validate against the pinned CA",
  "bridge.tls.unreachable": "Bridge TLS port is unreachable",
  "bridge.tls.handshake": "Could not establish a verified bridge TLS connection",
  "bridge.tls.expiresAt": "Bridge TLS certificate expires {date}",
  "bridge.tls.expiresSoon": "Certificate expires within 30 days",
  "bridge.tls.mismatch": "Bridge is serving a certificate with a different fingerprint than the deployed certificate",
  "bridge.status.ok":
    "Online",
  "bridge.status.pending_enrollment":
    "Pending enrollment",
  "bridge.status.down":
    "Unreachable",
  "bridge.status.stale":
    "No recent report",
  "bridge.status.identity_mismatch":
    "Identity mismatch",
  "bridge.status.unsupported":
    "Unsupported",
  "bridge.lastObserved":
    "Last report {at}",
  "bridge.neverObserved":
    "No report yet",
  "bridge.routes":
    "Routes",
  "bridge.noRoutes":
    "No routes",
  "bridge.routePolicy":
    "Route policy",
  "bridge.state.draft":
    "Draft",
  "bridge.state.active":
    "Active",
  "bridge.state.retiring":
    "Retiring",
  "bridge.mgmt.agent":
    "Bridge agent",
  "bridge.mgmt.notEnrolled":
    "Not enrolled: connect the agent with bridge-enroll",
  "bridge.mgmt.frps":
    "frps",
  "bridge.mgmt.wytunnel":
    "WyTunnel",
  "bridge.mgmt.frpsReachable":
    "{version}, reachable",
  "bridge.mgmt.frpsUnreachable":
    "agent cannot reach frps",
  "bridge.mgmt.frpsUnknown":
    "no data",
  "bridge.mgmt.lastPoll":
    "Last poll attempt",
  "bridge.mgmt.lastOk":
    "Last successful poll",
  "bridge.mgmt.problem":
    "Last problem",
  "bridge.mgmt.never":
    "—",
  "bridge.upd.title": "Agent update",
  "bridge.upd.installed": "Installed",
  "bridge.upd.offered": "Offered",
  "bridge.upd.none": "no approved image",
  "bridge.upd.last": "Last update",
  "bridge.upd.never": "never requested",
  "bridge.upd.button": "Update agent",
  "bridge.upd.unsupported": "The installed agent does not report update.v1: update it once by hand on the host.",
  "bridge.upd.state.queued": "queued",
  "bridge.upd.state.sent": "sent to the agent",
  "bridge.upd.state.acknowledged": "picked up by the host",
  "bridge.upd.state.running": "running",
  "bridge.upd.state.succeeded": "updated",
  "bridge.upd.state.rolled_back": "rolled back",
  "bridge.upd.state.rollback_failed": "rollback failed",
  "bridge.upd.state.failed": "failed",
  "bridge.upd.state.pickup_timeout": "expired, not started",
  "bridge.upd.contactLost": "Management contact lost since {at}: expected while the agent is replaced, waiting for the host's result.",
  "bridge.upd.contactLostBeforePickup": "Management contact lost since {at}, before the host acknowledged the request. The panel cannot tell whether the host started it, so the request stays outstanding: check the agent and the SSH forwarding. It ends when the agent answers.",
  "bridge.upd.pickupTimeout": "The agent confirmed the request expired before the host started it, so it will not be applied. It is not retried automatically: check systemctl status amnezia-bridge-agent-update.path on the bridge host, then request the update again.",
  "bridge.upd.ackOverdue": "Acknowledgement overdue since {at}: the agent answers but the host has not started the update. The request stays outstanding until the agent confirms it expired; check systemctl status amnezia-bridge-agent-update.path on the bridge host.",
  "bridge.upd.code": "Code",
  "bridge.upd.finished": "Finished {at}",
  "bridge.upd.dialogTitle": "Update the agent on {name}",
  "bridge.upd.dialogDesc": "Only the bridge agent is replaced. frps and the UDP forwards keep running. The systemd updater on the bridge host does the work: it validates the repository and digest itself and rolls the agent back if the new one fails its health check.",
  "bridge.upd.loading": "Loading update details…",
  "bridge.upd.image": "Image",
  "bridge.upd.alreadyOutstanding": "An update is already outstanding: asking again returns it.",
  "bridge.upd.noOffer": "The panel offers no image: set BRIDGE_AGENT_IMAGE_REPOSITORY and wait for a bridge-agent release.",
  "bridge.upd.confirm": "Request update",
  "bridge.upd.jobsDisabled": "Bridge jobs are disabled (VPN_BRIDGE_JOBS_ENABLED): an update request will be refused.",
  "bridge.upd.requested": "Update requested",
  "bridge.upd.replayed": "That update is already outstanding",
  "ov.bridgesTitle": "Bridges",
  "ov.bridgesActive": "active routes: {active}",
  "ov.bridgesAwgOk": "AWG working: {count}",
  "ov.bridgesAwgFailed": "AWG failing: {count}",
  "ov.bridgesAwgUnknown": "AWG unknown: {count}",
  "ov.bridgesNoActive": "no active routes",
  "ov.bridgesOpen": "Open bridges",
  "bridge.hostSetup":
    "Bridge host setup",
  "bridge.hostSetupHint":
    "Run on the bridge host, as root. Run the dry run first. No approved bridge-agent image is available yet: without --agent-image <image@sha256:…> (pinned by digest) only frps is installed and the script exits 60. Set BRIDGE_AGENT_IMAGE_REPOSITORY on the panel and publish a bridge-agent release to have it in the command.",
  "bridge.hostSetupHintImage":
    "Run on the bridge host, as root. Run the dry run first. The command already carries the approved bridge-agent image: {image}.",
  "bridge.dryRunCommand":
    "Dry run",
  "bridge.checkTlsCommand": "Check bridge TLS certificate",
  "bridge.installCommand":
    "Install",
  "bridge.removeCommand":
    "Remove",
  "bridge.copy":
    "Copy",
  "bridge.copied":
    "Copied",
  "bridge.copyFailed":
    "Could not copy to the clipboard",
  "bridge.nodeRoute":
    "Route",
  "bridge.nodeRouteEdit":
    "Edit route",
  "bridge.direct":
    "Direct",
  "bridge.routesTitle":
    "Node routes",
  "bridge.routesHint":
    "Choose whether a node is reached directly or through a bridge. A new route is prepared, set up on the hosts, verified and only then activated.",
  "bridge.awg31Only":
    "A bridge applies to genuine AWG 3.1 configs only. AWG 2 keys and the AWG 3 service's 2.0 fallback stay direct.",
  "bridge.selectNode":
    "VPN node",
  "bridge.selectNodePlaceholder":
    "Select a node",
  "bridge.pickNode":
    "Select a node to see its route.",
  "bridge.current":
    "Current route",
  "bridge.revision":
    "revision {revision}",
  "bridge.refresh":
    "Refresh",
  "bridge.useDirect":
    "Switch to Direct",
  "bridge.directHint":
    "Clients connect to the node directly.",
  "bridge.eligibility":
    "Config eligibility",
  "bridge.eligibilityHint":
    "A dry run over this node's stored configs. A route can be activated only while no config is unsupported.",
  "bridge.elig.awg31":
    "AWG 3.1 keys that will use the bridge: {count}",
  "bridge.elig.awg20":
    "AWG 3 keys on the 2.0 fallback (stay direct): {count}",
  "bridge.elig.awg2":
    "AWG 2 keys (stay direct): {count}",
  "bridge.elig.unsupported":
    "Unsupported configs: {count}",
  "bridge.elig.unsupportedIds":
    "Unsupported key ids: {ids}",
  "bridge.elig.blocked":
    "Activation will be refused until the unsupported configs are revoked or refreshed.",
  "bridge.prepareTitle":
    "Prepare bridge route",
  "bridge.prepare":
    "Prepare bridge route",
  "bridge.noBridgesYet":
    "Add a bridge in the Bridges section first.",
  "bridge.chooseBridge":
    "Bridge",
  "bridge.chooseBridgePlaceholder":
    "Choose a bridge",
  "bridge.freePorts":
    "{free} free",
  "bridge.prepareOptions":
    "Port settings",
  "bridge.portOverride":
    "UDP port (optional)",
  "bridge.portAuto":
    "Automatic",
  "bridge.prepared":
    "Route prepared",
  "bridge.preparedExisting":
    "This pairing already holds a route; showing it",
  "bridge.candidateRoute":
    "Candidate route",
  "bridge.retiringRoute":
    "Retiring route",
  "bridge.publicEntry":
    "Public entry",
  "bridge.localTarget":
    "Local target",
  "bridge.registration":
    "Registration",
  "bridge.marker":
    "Registration marker",
  "bridge.observedAt":
    "Observed at",
  "bridge.verification":
    "Verification",
  "bridge.unknown":
    "Unknown",
  "bridge.obs.online":
    "Online",
  "bridge.obs.offline":
    "Not registered",
  "bridge.obs.unknown":
    "Unknown",
  "bridge.ver.none":
    "Not verified",
  "bridge.ver.unknown":
    "No current evidence",
  "bridge.awg.ok":
    "Working",
  "bridge.awg.failed":
    "Failing",
  "bridge.awg.unknown":
    "No current data",
  "bridge.route.frpc":
    "frpc",
  "bridge.route.awg":
    "AWG path",
  "bridge.ver.valid":
    "Verified",
  "bridge.ver.failed":
    "Failed",
  "bridge.ver.expired":
    "Expired, verify again",
  "bridge.ver.marker_changed":
    "Node reconnected, verify again",
  "bridge.method.probe":
    "probe",
  "bridge.method.operator":
    "operator",
  "bridge.nodeSetup":
    "Node host setup (run as root on the VPN node)",
  "bridge.nodeSetupCredentials":
    "Use install-frpc.sh from the current panel release. Place this bridge's token and ca.crt files in",
  "bridge.hostSetupFirst":
    "Bridge host setup (once per bridge, as root on the bridge host)",
  "bridge.draftRegistrationRequired":
    "Install or start frpc on the VPN node. Give the bridge time to observe the registration, then refresh. Verify and activate the route once the registration is current.",
  "bridge.draftRegistrationRequiredWytunnel":
    "The WyTunnel link is not connected to the bridge yet. Click Apply now to start the transport, or activate the route without checks below.",
  "bridge.retiringRegistrationRequired":
    "Standard reactivation requires a current frpc registration. After removing frpc from the VPN node, refresh the status before releasing the route.",
  "bridge.retiringRegistrationRequiredWytunnel":
    "The WyTunnel link is currently offline on the bridge. Click Apply now to start it, or activate the route without checks below.",
  "bridge.refreshRegistration":
    "Refresh registration status",
  "bridge.routeDetails":
    "Route details",
  "bridge.verificationTools":
    "Verification tools",
  "bridge.verifyProbe":
    "Verify with probe",
  "bridge.probe.queued":
    "Probe check queued",
  "bridge.probe.pending":
    "A probe check is already queued",
  "bridge.probe.running":
    "A probe check is running",
  "bridge.testConfigNoKey":
    "Create an AWG 3.1 key of your own on this node to download a test config.",
  "bridge.testKey":
    "Test key",
  "bridge.testDownload":
    "Download test config",
  "bridge.testKeyIsolationHint":
    "Use a separate test key, or disconnect any other profile using this key before connecting.",
  "bridge.testDownloaded":
    "Test config downloaded and registration marker saved",
  "bridge.testDownloadedNoMarker":
    "The test config was downloaded without a registration marker.",
  "bridge.testRegistrationChanged":
    "The downloaded config is from a different registration or has no marker. Download it again and repeat the test, or enter the marker from an independent check.",
  "bridge.operatorConfirm":
    "I verified the connection through this route",
  "bridge.operatorConfirmHint":
    "Confirm after seeing an AWG handshake and loading a web page through this route.",
  "bridge.operatorMarkerHint":
    "If you checked the connection separately, enter the marker for the registration you tested.",
  "bridge.operatorMarkerMismatch":
    "Enter the current registration marker in Verification tools.",
  "bridge.confirmAndActivate":
    "Confirm and activate",
  "bridge.activate":
    "Activate",
  "bridge.activateWithoutChecks":
    "Activate without checks",
  "bridge.activated":
    "Route activated",
  "bridge.activatedUnverified":
    "Route activated (unverified). Verify traffic flows through the bridge.",
  "bridge.activatedOffline":
    "Route activated without checks — the tunnel is currently offline on the bridge. Traffic will flow once the connection recovers.",
  "bridge.activateUnverifiedWarning":
    "Route is online but unverified — activating it routes new and refreshed keys through this bridge immediately.",
  "bridge.activateOfflineWarning":
    "The tunnel is currently offline on the bridge (or status is stale). You can activate the route without checks, but traffic will not flow until the tunnel connects.",
  "bridge.activeOfflineWarning":
    "The active route's tunnel is currently offline — connections through this bridge will not work until the tunnel connects.",
  "bridge.switchedDirect":
    "Node switched to Direct",
  "bridge.unchanged":
    "Nothing to change",
  "bridge.cancelDraft":
    "Cancel route",
  "bridge.releaseRetiring":
    "Release route",
  "bridge.releaseTitle":
    "Release this route?",
  "bridge.releaseDesc":
    "The bridge port {entry} is freed. Run the remove command on the node first, then confirm.",
  "bridge.releaseConfirm":
    "Release",
  "bridge.released":
    "Route released",
  "bridge.err.generic":
    "The request failed",
  "bridge.err.BRIDGE_POOL_EXHAUSTED":
    "No free UDP port is left on this bridge.",
  "bridge.err.BRIDGE_PORT_TAKEN":
    "That UDP port is already held by another route.",
  "bridge.err.BRIDGE_WYPIE_PORT_TAKEN":
    "That WyPie UDP transport port is already used by another route on this node.",
  "bridge.err.BRIDGE_PORT_OUT_OF_RANGE":
    "That port is outside the bridge's UDP pool.",
  "bridge.err.BRIDGE_ROUTE_ACTIVE":
    "This route is active and cannot be changed or released.",
  "bridge.err.BRIDGE_ROUTE_UNVERIFIED":
    "The route is not verified for its current registration. Verify it again, then activate.",
  "bridge.err.BRIDGE_OBSERVATION_STALE":
    "The bridge has no fresh report for this route. Check that the node setup ran and the bridge is online, then refresh.",
  "bridge.err.BRIDGE_REVISION_CONFLICT":
    "The node's route changed elsewhere. The page was refreshed; check it and try again.",
  "bridge.err.BRIDGE_ROUTE_PAIR_CONFLICT":
    "This node and bridge already hold a route on a different port.",
  "bridge.err.BRIDGE_HAS_ROUTES":
    "The bridge still holds routes. Release them first.",
  "bridge.err.NODE_HAS_BRIDGE_ROUTES":
    "The node still holds bridge routes. Release them first.",
  "bridge.err.BRIDGE_IPV4_CONFLICT":
    "A bridge with this IPv4 address already exists.",
  "bridge.err.BRIDGE_UNSUPPORTED_CAPABILITY":
    "The installed bridge agent does not support this operation.",
  "bridge.err.BRIDGE_PROBE_UNAVAILABLE":
    "No external probe is enabled. You can use a test config for a manual check.",
  "bridge.err.BRIDGE_PROBE_CAPABILITY_MISSING":
    "The external probe does not support bridge route checks. You can use a test config for a manual check.",
  "bridge.err.BRIDGE_MANAGEMENT_URL_NOT_ALLOWED":
    "That management address is not one the panel may reach.",
  "bridge.err.BRIDGE_IDENTITY_MISMATCH":
    "The agent answers for a different bridge.",
  "bridge.err.BRIDGE_AGENT_UNAUTHORIZED":
    "The bridge agent rejected the API key.",
  "bridge.err.BRIDGE_AGENT_UNREACHABLE":
    "The bridge agent did not answer at the management address.",
  "bridge.err.BRIDGE_UPDATE_IN_PROGRESS":
    "Another agent update is already outstanding for this bridge.",
  "bridge.err.BRIDGE_UPDATE_NOT_ENROLLED":
    "The bridge agent is not enrolled: run bridge-enroll first.",
  "bridge.err.BRIDGE_UPDATE_NOT_OFFERED":
    "The panel does not offer that image. Reload the page.",
  "bridge.err.BRIDGE_TRANSPORT_UNSUPPORTED":
    "The bridge agent does not support remote transport control (transport.v1). Update bridge-agent and infra/bridge on the bridge host.",
  "bridge.err.BRIDGE_TRANSPORT_FAILED":
    "Failed to apply transport configuration on the bridge host.",
  "bridge.err.NODE_TRANSPORT_UNSUPPORTED":
    "The node agent does not support remote transport control. Sync infra/node and install amnezia-node-transport.path on the node host.",
  "bridge.err.NODE_TRANSPORT_FAILED":
    "Failed to apply transport configuration on the VPN node host.",
  "bridge.err.WYTUNNEL_VERSION_UNSUPPORTED":
    "The active WyTunnel release is older than v0.3.0 and does not support reverse or auto mode. Refresh or update the WyTunnel release.",
  "bridge.err.WYPIE_VERSION_UNSUPPORTED":
    "The active WyPie release is older than v1.3.0 and does not support reverse or auto mode. Refresh or update the WyPie release.",
  "bridge.err.BRIDGE_REVERSE_PORT_CONFLICT":
    "That reverse transport port is reserved or already used by another route on this bridge.",
  "bridge.err.BRIDGE_PANEL_DOOR_PORT_CONFLICT":
    "That panel door loopback port conflicts with a reserved bridge port.",
  "bridge.err.BRIDGE_JOBS_DISABLED":
    "Bridge background checks are disabled on this panel.",
  "bridge.err.BRIDGE_CONFIG_UNSUPPORTED":
    "Some stored configs cannot be moved to a bridge. Revoke or refresh them, then try again.",
  "bridge.err.BRIDGE_NOT_FOUND":
    "The bridge no longer exists.",
  "bridge.err.BRIDGE_ROUTE_NOT_FOUND":
    "The route no longer exists.",
  "bridge.err.BRIDGE_NODE_NOT_AWG31":
    "This node does not serve AWG 3.1, so it cannot use a bridge.",
  "bridge.err.BRIDGE_KEY_NOT_AWG3":
    "Only AWG 3.1 keys can be routed through a bridge.",
  "bridge.err.BRIDGE_ROUTE_WRONG_NODE":
    "The selected bridge route belongs to a different node.",
  "bridge.err.BRIDGE_TEST_KEY_WRONG_NODE":
    "That key belongs to another node.",
  "bridge.err.BRIDGE_TEST_KEY_UNSUITABLE":
    "The test key must be an active AWG 3.1 key.",
  "bridge.err.BRIDGE_CHECK_PENDING":
    "A probe check for an earlier registration is still running. Try again when it finishes.",
  "bridge.err.CONFIRMATION_REQUIRED":
    "Confirmation is required.",
  "bridge.serverListHint":
    "Configure the bridge for the node, then choose which IP addresses use it in exported configs.",
  "bridge.addressMode": "IP address routing",
  "bridge.addressInherit": "Follow policy",
  "bridge.addressDirect": "Direct",
  "bridge.addressViaBridge": "Via bridge",
  "bridge.addressNoActiveRoute": "The node has no active bridge. Configs currently use a direct connection.",
  "bridge.addressModeSaved": "IP address routing saved.",
  "bridge.noNodes": "No VPN servers have been added yet.",
  "bridge.expandDetails": "Configure route",
  "bridge.collapseDetails": "Hide details",
  "bridge.dropdownDirect": "Direct (no bridge)",
  "bridge.dropdownBridgeActive": "{name} · :{port} (active)",
  "bridge.dropdownBridgeReady": "{name} · :{port} (ready)",
  "bridge.dropdownBridgeDraft": "{name} · :{port} (draft)",
  "bridge.dropdownBridgeRetiring": "{name} · :{port} (retiring)",
  "bridge.dropdownBridgePrepare": "{name} · prepare ({free} free)",
  "bridge.needsVerifyHint":
    "This route is not online on the bridge yet — use the details below to click Apply now or Activate without checks to switch anyway.",
  "keyBridge.badgeDirectPinned": "Direct",
  "keyBridge.pendingSuffix": "waiting for config",
  "keyBridge.tipPendingDirect":
    "Bridge {name} ({entry}) is assigned, but the device still connects directly with its older config. It moves to the bridge after a new download or Refresh config and an import",
  "keyBridge.tipPendingNever": "Bridge {name} ({entry}) is assigned; this key has not connected yet",
  "keyBridge.tipConnectedUnassigned": "The device connects through a bridge that is no longer assigned to this key (an older route still forwards)",
  "keyBridge.badgeUserEnabled": "Bridge",
  "keyBridge.tipKey": "Via bridge {name} ({entry}) · pinned to key",
  "keyBridge.tipPolicy": "Via bridge {name} ({entry}) · follows routing settings",
  "keyBridge.tipDirectPinned":
    "Pinned to Direct (overrides user bridge policy)",
  "keyBridge.label": "Bridge routing",
  "keyBridge.hint":
    "Admins only. Route this key through a specific bridge or force Direct regardless of the user's policy.",
  "keyBridge.inherit": "Follow routing settings",
  "keyBridge.direct": "Direct (no bridge)",
  "keyBridge.route": "Via bridge",
  "keyBridge.selectBridge": "Bridge",
  "keyBridge.selectBridgePlaceholder": "Select a bridge",
  "keyBridge.noRoutesOnNode":
    "No bridge routes are prepared for this server yet.",
  "keyBridge.routeActive": "active",
  "keyBridge.routeDraft": "draft",
  "keyBridge.routeRetiring": "retiring",
  "policy.permissionsCardTitle": "Permissions, display & integrations",

  // Multi-exit & Topology (Level B)
  "keyCard.egressTooltipTitle": "Outbound route (Egress)",
  "keyCard.egressIp": "Exit: {ip}",
  "keyCard.egressDns": "DNS: {primary}",
  "keyCard.egressDnsPair": "DNS: {primary}, {secondary}",
  "keyCard.egressMode": "Mode: {mode}",
  "egress.mode.masquerade": "Single exit (masquerade)",
  "egress.mode.routed": "Multi-exit (routed)",
  "egress.modeState.idle": "idle",
  "egress.modeState.switching": "switching…",
  "egress.modeState.failed": "switch failed",
  "egress.daemon.unavailable": "daemon unavailable",
  "egress.daemon.masquerade_ready": "egressd ready",
  "egress.daemon.routed_active": "egressd active",
  "egress.daemon.conflict": "mode drift",
  "egress.daemon.degraded": "exit issues",
  "egress.hostState.active": "active",
  "egress.hostState.pending": "pending",
  "egress.hostState.missing_ip": "IP missing on host",
  "egress.hostState.gateway_error": "gateway error",
  "egress.hostState.daemon_offline": "daemon offline",
  "egress.hostState.disabled": "disabled",
  "egress.manage": "Topology & exits",
  "egress.summaryMasquerade": "Masquerade · {ip}",
  "egress.summaryRouted": "Routed · exits: {active}/{total}",
  "egress.driftBadge": "Mode drift",
  "egress.dialogTitle": "Entry → Exit Topology · {name}",
  "egress.dialogDesc": "Configure inbound addresses (Entry), outbound Exit IPs, DNS, and host routing mode.",
  "egress.sectionMode": "Outbound mode (Egress)",
  "egress.modeSummaryRouted": "Each server variant can exit through its own Exit IP with per-exit DNS and host safety filters.",
  "egress.modeSummaryMasquerade": "Standard mode: all client traffic exits via the server's single primary IP (container NAT). Switch to routed to assign separate Exit IPs.",
  "egress.modeExplainHint": "Masquerade is the default mode: all VPN client traffic leaves through the server's single primary IP (NAT inside the AWG container). Routed mode uses host amnezia-egressd to route each variant/user through its own dedicated Exit IP with per-exit DNS and safety filters (SMTP/RFC1918).",
  "egress.driftAlert": "DB expects «{db}», while the host runs «{host}». Sync preserves live traffic; align the mode below.",
  "egress.adoptHost": "Adopt host mode",
  "egress.switchToRouted": "Enable multi-exit (routed)",
  "egress.switchToMasquerade": "Switch to single exit (masquerade)",
  "egress.switchBlockedUnavailable": "Switching is unavailable: amnezia-egressd is unreachable. Update the node agent; on older nodes with a custom compose.yaml, ensure /run/amnezia-egress is mounted (or run install-host-services.sh).",
  "egress.switchBlockedNoExits": "Add and enable at least one Exit IP before switching to routed mode.",
  "egress.switchBlockedSubnetConflict": "Tunnel subnet 10.90.0.0/22 conflicts with a host route — switching to routed is blocked.",
  "egress.blockSmtp": "Block outbound SMTP (port 25)",
  "egress.blockSmtpHint": "Enabled by default to protect exit IPs from spam abuse reports and host bans. Mail clients (ports 465/587) and webmail continue to work.",
  "egress.isolatePrivate": "Isolate private subnets (RFC1918)",
  "egress.isolatePrivateHint": "Blocks VPN clients from reaching private/internal ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 100.64.0.0/10, 127.0.0.0/8), including VPS LANs and cloud metadata. Enabled by default.",
  "egress.filtersRoutedOnlyHint": "Filters are enforced on the host in routed mode (in masquerade they are saved and apply once switched to routed).",
  "egress.routingTable": "Table (200–219, auto)",
  "egress.routingTableHint": "Dedicated Linux policy-routing table ID (200–219) for this exit. Leave blank to auto-allocate.",
  "egress.invalidRoutingTable": "Routing table ID must be an integer between 200 and 219 (or blank for auto).",
  "egress.savePolicy": "Save filters",
  "egress.modeQueued": "Egress mode switch queued",
  "egress.modeAdopted": "Adopted host egress mode",
  "egress.sectionExits": "Physical Exit IPs",
  "egress.sectionExitsHint": "Public IPv4 addresses on this host used as outbound source IPs (SNAT) in routed mode. Each exit can have its own DNS pair and Linux routing table.",
  "egress.detectedTitle": "Detected on host network interfaces",
  "egress.detectedGateway": "gw {gw}",
  "egress.detectedTable": "table {table}",
  "egress.quickAddExit": "Add as Exit",
  "egress.noExits": "No additional Exit IPs configured yet.",
  "egress.defaultExitBadge": "default",
  "egress.allowAsEntry": "Allowed as Entry",
  "egress.allowAsEntryHint": "By default the panel warns when an Exit IP matches an Entry IP (to avoid correlating entry and exit). Enable this when intentionally reusing one IP for both.",
  "egress.verifyBtn": "Verify",
  "egress.swapBtn": "Hot-swap IP",
  "egress.editBtn": "Edit",
  "egress.deleteBtn": "Remove",
  "egress.deleteConfirm": "Remove Exit IP {ip}? Reassign any variants using it before deleting.",
  "egress.usedInRouteCannotDelete": "Reassign variants off this exit before removing",
  "egress.verifyOk": "OK · observed IP {ip} ({httpMs} ms), DNS {dnsMs} ms",
  "egress.verifyFail": "Error: {detail}",
  "egress.addExitForm": "Add Exit IP manually",
  "egress.editExitTitle": "Edit exit · {ip}",
  "egress.exitEnabled": "Exit enabled",
  "egress.exitEnabledHint": "Disabled exits are excluded from routing and cannot be assigned to new variants.",
  "egress.fieldLabel": "Label / name",
  "egress.fieldInterface": "Network interface",
  "egress.fieldGateway": "Gateway",
  "egress.fieldRoutingTable": "Routing table",
  "egress.fieldNewIpv4": "New Exit IPv4",
  "egress.dnsPresetsLabel": "Quick DNS:",
  "egress.advancedNetworkGroup": "Network overrides (optional — blank = auto-detect)",
  "egress.metaIface": "Interface {value}",
  "egress.metaGw": "Gateway {value}",
  "egress.metaTable": "Table {value}",
  "egress.subnetWarningShared": "Exit shares subnet {cidr} with Entry {entry} — inbound and outbound traffic may be correlated (enable \"Allowed as Entry\" if intentional).",
  "egress.subnetWarningSame24": "Exit is in the same /24 subnet as Entry {entry} — inbound and outbound traffic may be correlated (enable \"Allowed as Entry\" if intentional).",
  "egress.ipv4": "Exit IPv4",
  "egress.label": "Label (e.g. DE-Exit-2)",
  "egress.interfaceName": "Interface (e.g. eth0)",
  "egress.gatewayIpv4": "Gateway (blank = auto)",
  "egress.dnsPrimary": "Primary DNS",
  "egress.dnsSecondary": "Secondary DNS",
  "egress.amneziaDnsDnat": "Redirect AmneziaDNS (172.29.172.254)",
  "egress.amneziaDnsDnatHint": "Redirects client DNS queries sent to AmneziaVPN's built-in DNS address (172.29.172.254:53) to this exit's Primary DNS over its Exit IP, preventing DNS leaks for older configs.",
  "egress.enforceDnsDnat": "Intercept all DNS (:53)",
  "egress.enforceDnsDnatHint": "Redirects any external client DNS query to this exit's DNS. Overrides manual device DNS.",
  "egress.addExitBtn": "Add Exit IP",
  "egress.swapTitle": "Hot-swap Exit IP ({ip})",
  "egress.swapHint": "Updates SNAT and flushes conntrack live without re-issuing client configs.",
  "egress.swapApply": "Apply hot-swap",
  "egress.sectionVariants": "Server variants (Entry → Exit)",
  "egress.sectionVariantsHint": "A server variant pairs an Entry IP (where clients connect) with an Exit IP (what websites see). One Entry IP can expose multiple variants with different Exit IPs.",
  "egress.addVariantTitle": "Add address or exit variant",
  "egress.entryIpv4": "Entry IPv4",
  "egress.entryName": "Location name (Entry)",
  "egress.customName": "Custom display name (optional)",
  "egress.exitSelect": "Exit IP",
  "egress.exitDefaultOption": "Default ({ip})",
  "egress.addVariantBtn": "Add variant",
  "egress.renameGroup": "Rename whole location",
  "egress.removeVariantConfirm": "Remove variant «{name}»?",
  "egress.txStat": "TX: {bytes}",
  "egress.hostIpsTitle": "Host IP addresses (Entry / Exit)",
  "egress.hostIpsTruncated": "This list is incomplete: the host has more IP addresses than its report holds.",
  "egress.hostIpsHint": "Detected on host network interfaces. Attach in 1 click as Entry, Exit, or both.",
  "egress.hostIpRole.both": "Entry + Exit",
  "egress.hostIpRole.entry": "Entry only",
  "egress.hostIpRole.exit": "Exit only",
  "egress.hostIpRole.unassigned": "Unassigned",
  "egress.quickAddEntry": "Add as Entry",
  "egress.quickAddBoth": "Add as Entry + Exit",
  "egress.makeDefault": "Make default",
  "egress.usedByVariants": "Used by: {names}",
  "egress.unusedExit": "Unused by variants",
  "egress.inlineExitLabel": "Exit",
  "egress.pickHostIp": "Quick pick host IP",
  "egress.exitSwitched": "Variant Exit IP switched",

  // Overview Overhaul & Attention Shelf
  "ov.pulse.nodesOk": "Nodes: {healthy}/{total}",
  "ov.pulse.routedCount": "Multi-exit: {count}",
  "ov.pulse.exitsOk": "Exits: {active}/{total}",
  "ov.pulse.preAlert": "Pre-alert: {count}",
  "ov.pulse.egressIssues": "Egress issues: {count}",
  "ov.pulse.bridgesOk": "Bridges: {online}/{total}",
  "ov.pulse.probeIncidents": "Probe incidents: {count}",
  "ov.pulse.serviceFailures": "Service failures: {count}",
  "ov.pulse.peersOnline": "Online: {online}/{keys}",
  "ov.pulse.quotaPending": "Quota requests: {count}",
  "ov.pulse.unknown": "Status unknown · monitoring data unavailable",
  "ov.pulse.allGood": "All systems healthy · 0 active incidents",
  "ov.attention.title": "Needs attention",
  "ov.attention.drift": "{node}: DB «{db}», host «{host}»",
  "ov.attention.nodeError": "{node}: {error}",
  "ov.attention.egressState": "{node}: egress ({state})",
  "ov.attention.exitError": "{node} ({ip}): {state}",
  "ov.attention.probeIncident": "Probe unreachable: {node}",
  "ov.attention.serviceFail": "{node}: check failed «{check}»",
  "ov.attention.quota": "Pending quota requests: {count}",
  "ov.attention.openNodes": "Open nodes",
  "ov.nodeCard.moreVariants": "+{count}",
  "ov.nodeCard.vitals": "Resources",
  "ov.nodeCard.bridgeBadge": "Bridge: {name}",
  "ov.nodeCard.onlinePeers": "{count} online",
  "ov.nodeCard.preAlertBadge": "{fails}/{threshold}",
  "ov.nodeCard.exitIssueBadge": "exit issues: {count}",
  "ov.nodeCard.serviceFailBadge": "fail: {name}",

  // Overview Fleet Topology Map
  "ov.map.title": "Fleet topology",
  "ov.map.subtitle": "Traffic path from panel through bridges and nodes to physical Exit IPs",
  "ov.map.expand": "Expand map",
  "ov.map.collapse": "Collapse map",
  "ov.map.colPanel": "Panel",
  "ov.map.colBridges": "Bridges",
  "ov.map.colNodes": "VPN nodes",
  "ov.map.colEntries": "Entry variants",
  "ov.map.colExits": "Physical Exit IPs",
  "ov.map.panelLabel": "Control panel",
  "ov.map.direct": "Direct",
  "ov.map.viaBridge": "Via {name}",
  "ov.map.openNode": "Open node",
  "ov.map.openBridges": "Open bridges",
  "ov.map.peersOnline": "{keys} keys · {online} online",
  "ov.map.empty": "No servers configured yet to render topology",
  "ov.map.selectedPath": "Selected path",
  "ov.map.clearSelection": "Clear selection",
  "ov.map.clickHint": "Hover to highlight path · click to configure",
  "ov.map.sharedExitTitle": "Shared Exit IP used by {count} Entry variants",
  "ov.map.daemonShort.routed_active": "active",
  "ov.map.daemonShort.masquerade_ready": "masq",
  "ov.map.daemonShort.degraded": "degraded",
  "ov.map.daemonShort.conflict": "drift",
  "ov.map.daemonShort.unavailable": "offline",

  // Diagnostics & Reachability Egress
  "nodes.diag.healthy": "Healthy nodes: {ok}/{total}",
  "nodes.diag.errors": "Errors/stopped: {count}",
  "nodes.diag.incidents": "Probe incidents: {count}",
  "nodes.diag.preAlert": "Pre-alert (1+ fail): {count}",
  "nodes.diag.egressIssues": "Egress issues: {count}",
  "nodes.bridgeDirectBtn": "Set direct",
  "nodes.bridgeDirectConfirm": "Disconnect bridge on «{name}» and switch it to Direct?",
  "reachability.expectedEgress": "expected {ip}",
  "reachability.observedEgress": "observed {ip}",
  "reachability.egressMismatch": "egress mismatch",
  "reachability.preAlert": "warning: {count}",
  "checks.byExit": "Per-exit checks (Routed):",
  "checks.nodeLevel": "Node (shared):",

  // Users key reassign
  "users.reassignEndpoint": "Change exit / variant",
  "users.reassignTitle": "Change server / exit variant",
  "users.reassignDesc": "Choose a variant on this node for «{label}».",
  "users.reassignHintSameEntry": "When Entry IP and DNS match, egress switches live without re-issuing the config.",
  "users.reassignHintReimport": "If Entry IP or DNS changes, the user must re-download or refresh the config.",
  "users.reassignDone": "Key variant updated",
  "users.reassignSubmit": "Apply variant",

  // Audit Egress events
  "audit.exact.node.egress_created": "Added Exit IP",
  "audit.exact.node.egress_updated": "Updated Exit IP",
  "audit.exact.node.egress_deleted": "Removed Exit IP",
  "audit.exact.node.egress_swapped": "Hot-swapped Exit IP",
  "audit.exact.node.egress_mode_requested": "Requested Egress mode switch",
  "audit.exact.node.egress_mode_adopted": "Adopted host Egress mode",
  "audit.exact.admin.keys.endpoint_reassigned": "Reassigned key variant",
  "audit.meta.mode": "Mode",
  "audit.meta.previousMode": "Previous mode",
  "audit.meta.egressIpId": "Exit IP",
  "audit.meta.fromEndpointId": "From variant",
  "audit.meta.toEndpointId": "To variant",
  "audit.meta.ipv4": "IPv4",
  "audit.meta.fromIpv4": "From IPv4",
  "audit.meta.toIpv4": "To IPv4",

  // Bridge WyTunnel & optional FRP
  "bridge.transport.label": "Transport",
  "bridge.transport.frp_tcp": "FRP (TCP)",
  "bridge.transport.wytunnel": "WyTunnel (FakeTCP)",
  "bridge.transport.wypie": "WyPie",
  "bridge.transport.wypieDesc":
    "Private multi-carrier WyPie protocol (UDP Datagram, ESP, TCP2, Synapse, non-443 & overlay carriers).",
  "bridge.route.wypie": "WyPie",
  "bridge.wypie.section.core": "Core & mode",
  "bridge.wypie.section.non443": "Non-443 & encrypted carriers",
  "bridge.wypie.section.overlay": "Overlay & IPv6 AnyIP",
  "bridge.wypie.section.stealth": "Stealth & crypto",
  "bridge.wypie.datagramAlwaysOn": "Datagram always enabled",
  "bridge.wypie.enableEsp": "Enable RawEsp (proto 50)",
  "bridge.wypie.enableTcp2": "Enable StatefulTcpV2 (raw TCP + cBPF)",
  "bridge.wypie.tcp2PortStart": "TCP2 port start",
  "bridge.wypie.tcp2PortEnd": "TCP2 port end",
  "bridge.wypie.tcp2Mode": "TCP2 mode",
  "bridge.wypie.tcp2Mode.stateful": "Stateful (default)",
  "bridge.wypie.tcp2Mode.phantom": "Phantom",
  "bridge.wypie.tcp2Mode.half-chiral": "Half-chiral",
  "bridge.wypie.citadelSlots": "Citadel slots",
  "bridge.wypie.workhorseSlots": "Workhorse slots",
  "bridge.wypie.ratchetInterval": "DH ratchet interval (s)",
  "bridge.wypie.enableCanary": "SiegeLock Canary & Fail-Open SeedCoord",
  "bridge.wypie.connectMode": "Connection direction (WyPie)",
  "bridge.wypie.mode.autoDesc":
    "Automatically switches initiator to the reserve direction and fails back via DirProbe.",
  "bridge.wypie.autoFailbackHint":
    "Periodically probes the preferred direction with DirProbe before failing back.",
  "bridge.wypie.reversePort": "Bridge reverse UDP port",
  "bridge.wypie.reversePortAuto": "Auto (= WyPie UDP port)",
  "bridge.wypie.activeDirection": "Direction",
  "bridge.wypie.direction.forward": "forward (→)",
  "bridge.wypie.direction.reverse": "reverse (←)",
  "bridge.wypie.direction.none": "none",
  "bridge.wypie.enableSynapse": "Enable Synapse (64B handshake)",
  "bridge.wypie.carrierListenerSide": "Carrier listener side",
  "bridge.wypie.carrierListenerSide.auto": "Auto (follow direction)",
  "bridge.wypie.carrierListenerSide.node": "Node (exit)",
  "bridge.wypie.carrierListenerSide.bridge": "Bridge",
  "bridge.wypie.l35Protos": "L3.5 protocols (CSV)",
  "bridge.wypie.l35QuickChips": "Quick toggle (v2.1):",
  "bridge.wypie.enableIcmpReply": "Enable ICMP Echo Reply",
  "bridge.wypie.enableStunMorph": "Enable STUN morphing",
  "bridge.wypie.tlsListen": "TLS listen (addr:port)",
  "bridge.wypie.tlsRemote": "TLS remote (addr:port)",
  "bridge.wypie.tlsDecoy": "TLS decoy (addr:port)",
  "bridge.wypie.tlsSni": "TLS SNI",
  "bridge.wypie.tlsPqClientHello": "TLS PQ ClientHello mimicry",
  "bridge.wypie.tlsStreamQuantumBytes": "TLS stream rotation quantum (bytes, 0 = off)",
  "bridge.wypie.quicBind": "QUIC bind (addr:port)",
  "bridge.wypie.quicRemote": "QUIC remote (addr:port)",
  "bridge.wypie.quicDecoy": "QUIC decoy (addr:port)",
  "bridge.wypie.altTlsListen": "Alt-TLS listen (addr:port)",
  "bridge.wypie.altTlsRemote": "Alt-TLS remote (addr:port)",
  "bridge.wypie.srtpBind": "DTLS-SRTP bind (addr:port)",
  "bridge.wypie.srtpRemote": "DTLS-SRTP remote (addr:port)",
  "bridge.wypie.sshListen": "SSH-2 listen (addr:port)",
  "bridge.wypie.sshRemote": "SSH-2 remote (addr:port)",
  "bridge.wypie.sshDecoy": "SSH-2 decoy (addr:port)",
  "bridge.wypie.cdnWsHeading": "CDN WebSocket",
  "bridge.wypie.cdnWsListen": "CDN WS listen (addr:port)",
  "bridge.wypie.cdnWsRemote": "CDN WS remote (addr:port)",
  "bridge.wypie.cdnWsHost": "CDN WS Host / SNI",
  "bridge.wypie.cdnWsPath": "CDN WS path",
  "bridge.wypie.cdnWsTls": "CDN WS over TLS (WSS)",
  "bridge.wypie.cdnWsSpkiPin": "CDN WS SPKI pin (SHA-256 hex/base64)",
  "bridge.wypie.turnHeading": "WebRTC TURN",
  "bridge.wypie.turnBind": "TURN bind (addr:port)",
  "bridge.wypie.turnRelay": "TURN relay (addr:port)",
  "bridge.wypie.turnChannel": "TURN channel (16384–32767)",
  "bridge.wypie.ipv6AnyipHeading": "IPv6 AnyIP",
  "bridge.wypie.bridgeIpv6AnyipPrefix": "Bridge IPv6 AnyIP prefix (/48 or /64)",
  "bridge.wypie.nodeIpv6AnyipPrefix": "Node IPv6 AnyIP prefix (/48 or /64)",
  "bridge.wypie.bridgeIpv6AnyipAddr": "Bridge IPv6 AnyIP address",
  "bridge.wypie.nodeIpv6AnyipAddr": "Node IPv6 AnyIP address",
  "bridge.wypie.ipv6AnyipZeroHeader": "IPv6 AnyIP Zero-Header (requires both prefixes)",
  "bridge.wypie.chiralBipartiteAf": "Chiral bipartite AF (IPv4/IPv6 split)",
  "bridge.wypie.pqHybrid": "Post-quantum hybrid key exchange (PQ Hybrid)",
  "bridge.wypie.mirageMode": "Mirage cover traffic mode",
  "bridge.wypie.mirageMode.off": "Off",
  "bridge.wypie.mirageMode.citadel": "Citadel",
  "bridge.wypie.mirageMode.full": "Full",
  "bridge.wypie.morphProfile": "Packet morph profile",
  "bridge.wypie.morphProfile.auto": "Auto",
  "bridge.wypie.morphProfile.uniform": "Uniform",
  "bridge.wypie.morphProfile.srtp": "SRTP",
  "bridge.wypie.morphProfile.quic": "QUIC",
  "bridge.wypie.morphProfile.dns-edns0": "DNS EDNS0",
  "bridge.wypie.parasiteProfile": "Traffic parasite profile",
  "bridge.wypie.parasiteProfile.off": "Off",
  "bridge.wypie.parasiteProfile.openssh-git": "OpenSSH / Git",
  "bridge.wypie.parasiteProfile.webrtc-720p": "WebRTC 720p",
  "bridge.wypie.parasiteProfile.dot-853": "DNS-over-TLS (853)",
  "bridge.wypie.adaptProbeSecs": "Adaptive probe interval (5–3600 s)",
  "bridge.wypie.synapsePhase": "Synapse",
  "bridge.wypie.carrierMask": "Mask",
  "bridge.wypie.pathDecision": "Decision",
  "bridge.wypie.bidirectionalDirect": "Bidir direct",
  "bridge.wypie.halfOpen": "Half-open",
  "bridge.wypie.tlsRotations": "TLS rotations",
  "bridge.wypie.quarantineTransitions": "Quarantine",
  "bridge.wypie.activeCarriers": "Active carriers",
  "bridge.wypie.activeMorphProfile": "Morph",
  "bridge.wypie.effectiveInnerMtu": "Inner MTU",
  "bridge.wypie.spoofedSrcDrops": "Spoofed src drops",
  "bridge.wypie.wsRxFrames": "WS RX frames",
  "bridge.wypie.turnRxFrames": "TURN RX frames",
  "bridge.wypie.validation.slots":
    "Citadel slots (1–8) + Workhorse slots (1–24) must be <= 20.",
  "bridge.wypie.validation.tcp2Ports":
    "TCP2 port range must satisfy 1 <= start <= 65500 and start <= end <= 65535.",
  "bridge.wypie.validation.ratchet": "Ratchet interval must be 0..86400 seconds.",
  "bridge.wypie.validation.reversePort": "Reverse UDP port must be 1..65535.",
  "bridge.wypie.validation.cdnWsSpkiRequired":
    "CDN WS SPKI pin (SHA-256) is required when CDN WS TLS is enabled.",
  "bridge.wypie.validation.cdnWsTlsRequired":
    "Enable CDN WS over TLS when a CDN WS SPKI pin is set.",
  "bridge.wypie.validation.ipv6ZeroHeaderPrefixes":
    "IPv6 AnyIP Zero-Header requires both bridge and node IPv6 prefixes.",
  "bridge.wypie.validation.turnChannelRange":
    "TURN channel must be an integer between 16384 and 32767.",
  "bridge.wypie.validation.tlsStreamQuantumRange":
    "TLS stream quantum must be 0 (off) or between 65536 and 134217728 bytes.",
  "bridge.wypie.validation.adaptProbeRange":
    "Adaptive probe interval must be an integer between 5 and 3600 seconds.",
  "bridge.wypie.validation.carrierPairRequired":
    "Carrier {carrier} requires both listen/bind and remote/relay endpoints.",
  "bridge.wypie.validation.l35InvalidProto": "Unknown L3.5 protocol: {proto}.",
  "bridge.wypie.validation.synapseRequired":
    "Enable Synapse when configuring L3.5, ICMP, STUN, TLS, Alt-TLS, QUIC, SRTP, SSH, CDN WS, or TURN carriers.",
  "bridge.transport.defaultLabel": "Default route transport",
  "bridge.transport.configure": "Transport",
  "bridge.transport.configureTip":
    "Configure the transport (WyTunnel or FRP TCP) and its parameters for this route",
  "bridge.transport.title": "Route transport settings",
  "bridge.transport.desc":
    "Choose the transport between bridge and node. WyTunnel uses FakeTCP with a persistent multi-tunnel pool and seamless auto-rotation; inactive frpc can be stopped so it consumes 0 RAM/CPU.",
  "bridge.transport.saved": "Transport settings saved",
  "bridge.transport.saveOnly": "Save only",
  "bridge.transport.saveAndApply": "Save & Apply",
  "bridge.transport.applying": "Applying...",
  "bridge.transport.applied": "Transport {transport} took over traffic ({ip})",
  "bridge.transport.applyFailed": "Failed to apply transport live",
  "bridge.transport.notConnected": "The transport was applied, but the tunnel is not connected yet. Check the route status.",
  "bridge.transport.savedNotApplied": "Settings were saved but not applied",
  "bridge.transport.rolledBack": "Bridge cutover failed — frpc was restored automatically.",
  "bridge.transport.applyNow": "Apply",
  "bridge.transport.applyNowTip":
    "Apply the selected transport and restart the tunnel on the bridge and node",
  "bridge.transport.stopNow": "Stop",
  "bridge.transport.stopNowTip":
    "Stop the transport tunnel for this route on the bridge and node",
  "bridge.transport.stopConfirm": "Stop this route tunnel on both the node and bridge? Bridge traffic will stop until re-applied.",
  "bridge.transport.stopped": "Route tunnel stopped on node and bridge",
  "bridge.transport.frpDesc": "Classic TCP tunnel over frpc/frps.",
  "bridge.transport.wytunnelDesc":
    "Rust FakeTCP (~3 MB RAM) with persistent tunnel pool, 0 ms failover, and seamless auto-rotation.",
  "bridge.wytunnel.poolSize": "Persistent tunnels per node",
  "bridge.wytunnel.connectMode": "Connection direction (FakeTCP)",
  "bridge.wytunnel.mode.forward": "Forward (bridge -> node)",
  "bridge.wytunnel.mode.forwardDesc":
    "Bridge initiates connections to the node. Standard default mode.",
  "bridge.wytunnel.mode.reverse": "Reverse (node -> bridge)",
  "bridge.wytunnel.mode.reverseDesc":
    "Node dials back to the bridge. Survives blocked bridge egress.",
  "bridge.wytunnel.mode.auto": "Auto (bidirectional pool)",
  "bridge.wytunnel.mode.autoDesc":
    "Automatically refills via the reserve direction and smoothly fails back.",
  "bridge.wytunnel.autoPreferred": "Preferred direction",
  "bridge.wytunnel.autoPreferredForward": "Forward (bridge -> node)",
  "bridge.wytunnel.autoPreferredReverse": "Reverse (node -> bridge)",
  "bridge.wytunnel.autoFailoverDelay": "Failover delay (sec)",
  "bridge.wytunnel.autoFailoverDelayHint":
    "Seconds of degraded pool before reserve direction refills missing streams (5–300 sec).",
  "bridge.wytunnel.autoFailback": "Automatic failback to preferred direction",
  "bridge.wytunnel.autoFailbackHint":
    "Periodically probes preferred direction with a 30s canary stream before migrating back smoothly.",
  "bridge.wytunnel.autoFailbackProbe": "Failback probe interval (sec)",
  "bridge.wytunnel.reversePort": "Bridge reverse TCP port",
  "bridge.wytunnel.reversePortAuto": "Auto (= WyTunnel TCP port)",
  "bridge.wytunnel.reserveDirectionBadge": "reserve",
  "bridge.wytunnel.reserveDirectionHint":
    "Auto mode is currently serving via the reserve direction.",
  "bridge.wytunnel.failbacks": "Failbacks",
  "bridge.wytunnel.wireTransportSection": "Wire transports (TX / RX)",
  "bridge.wytunnel.wireTransportHint":
    "Pick outbound (bridge -> node) and inbound (node -> bridge) protocols independently. ESP (proto 50) and L2TPv3 (proto 115) run directly over IPv4 without TCP/UDP.",
  "bridge.wytunnel.txTransport": "Outbound TX (bridge -> node)",
  "bridge.wytunnel.rxTransport": "Inbound RX (node -> bridge)",
  "bridge.wytunnel.wire.faketcp": "FakeTCP",
  "bridge.wytunnel.wire.esp": "ESP (IP 50)",
  "bridge.wytunnel.wire.l2tpv3": "L2TPv3 (IP 115)",
  "bridge.wytunnel.fallbackTx": "TX fallback (optional)",
  "bridge.wytunnel.fallbackRx": "RX fallback (optional)",
  "bridge.wytunnel.fallbackDelay": "Fallback delay (sec)",
  "bridge.wytunnel.fallbackFailback": "Automatic failback to primary protocol",
  "bridge.wytunnel.fallbackFailbackHint":
    "Periodically probes the primary wire transport and migrates back once healthy.",
  "bridge.wytunnel.fallbackProbe": "Failback probe interval (sec)",
  "bridge.wytunnel.cipher": "Wire protection (PSK)",
  "bridge.wytunnel.cipherAead": "ChaCha20-Poly1305 (AEAD + anti-replay)",
  "bridge.wytunnel.cipherNone": "None (BLAKE2s MAC + anti-replay)",
  "bridge.wytunnel.cipherHint":
    "A 32-byte PSK is generated automatically and stored encrypted. Choose None to save CPU when inner traffic is already WireGuard/AWG.",
  "bridge.wytunnel.fallbackActiveBadge": "fallback",
  "bridge.wytunnel.fallbackActiveHint": "Route is currently running on a fallback wire transport.",
  "bridge.wytunnel.transportFailovers": "Wire transport failovers",
  "bridge.wytunnel.transportFailbacks": "Wire transport failbacks",
  "bridge.wytunnel.poolSizeHint":
    "Recommended: 10 tunnels per node. Set 0 for on-demand direct mode.",
  "bridge.wytunnel.directMode": "Direct (0)",
  "bridge.wytunnel.rotateInterval": "Auto-rotation interval",
  "bridge.wytunnel.rotateIntervalHint":
    "The oldest tunnel is seamlessly replaced in the background so streams do not live forever and users notice zero drop.",
  "bridge.wytunnel.rotateOff": "Off",
  "bridge.wytunnel.rotateDrain": "Drain window (sec)",
  "bridge.wytunnel.keepalive": "Keepalive (sec)",
  "bridge.wytunnel.transportPort": "WyTunnel TCP port",
  "bridge.wytunnel.fec": "FEC (packet loss recovery)",
  "bridge.wytunnel.fecOff": "Off (recommended while loss < 0.2%)",
  "bridge.wytunnel.handshake": "Handshake mimicry",
  "bridge.wytunnel.handshakeNone": "Off",
  "bridge.wytunnel.handshakeTls": "TLS 1.3 ClientHello",
  "bridge.wytunnel.handshakeWs": "HTTP WebSocket Upgrade",
  "bridge.wytunnel.handshakeCustom": "Custom packet (Base64)",
  "bridge.wytunnel.handshakeSni": "SNI (optional)",
  "bridge.wytunnel.handshakeSniHint":
    "Leave blank (omitted cleanly per RFC 6066) or use your own neutral subdomain. Avoid third-party brands.",
  "bridge.wytunnel.handshakeHost": "Host (optional)",
  "bridge.wytunnel.handshakePath": "HTTP path",
  "bridge.wytunnel.handshakeWsHint":
    "Mimics HTTP/1.1 101 Switching Protocols — naturally explains binary AWG 3.1 frames on ports 14100+ without TLS SNI.",
  "bridge.wytunnel.handshakeData": "Payload (Base64, 1–600 bytes)",
  "bridge.wytunnel.handshakeDataPreset": "TLS header",
  "bridge.wytunnel.handshakeDataHint":
    "Static packet (for example a captured ClientHello dump). Filtered automatically on ingress.",
  "bridge.wytunnel.handshakeCustomRequired":
    "Provide a Base64 payload for Custom packet mode",
  "bridge.wytunnel.ebpf": "eBPF NIC offload (direct mode)",
  "bridge.wytunnel.nodeTargetIp": "Target node IPv4 for bridge (optional)",
  "bridge.wytunnel.nodeTargetIpPlaceholder": "Auto (node public IP)",
  "bridge.wytunnel.nodeTargetIpHint":
    "Override which node IPv4 the bridge connects to (useful on multi-IP nodes where the primary IP is filtered from the bridge).",
  "bridge.manualCommandsFallback": "Manual host commands (fallback)",
  "bridge.wytunnel.advanced": "Advanced WyTunnel options",
  "bridge.wytunnel.tunnels": "Tunnels",
  "bridge.wytunnel.rtt": "Pool RTT",
  "bridge.wytunnel.rotations": "Rotations",
  "bridge.wytunnel.failovers": "Failovers",
  "bridge.wytunnel.sessions": "Sessions",
  "bridge.wytunnel.nodeSetup":
    "1. Install on VPN node (automatically stops & disables inactive frpc)",
  "bridge.wytunnel.bridgeSetup": "2. Install on bridge host",
  "bridge.wytunnel.bridgeRemove": "Remove WyTunnel route on bridge",
  "bridge.wytunnel.keepaliveInvalid": "Keepalive must be 0 (off) or between 5 and 300 seconds",
  "bridge.wytunnel.disableFrpcCmd": "Disable inactive frpc on node (0 RAM / 0 CPU)",
  "bridge.wytunnel.disableFrpsCmd": "Disable inactive frps on bridge (0 RAM / 0 CPU)",
  "bridge.wytunnel.releaseLabel": "WyTunnel {tag}",
  "bridge.wytunnel.releaseRefreshAria": "Check for a newer WyTunnel release",
  "bridge.wytunnel.releaseRefreshed": "Resolved WyTunnel release: {tag}",
  "bridge.wytunnel.upgradeHint":
    "WyTunnel v{target} is available. Re-run the route setup commands on the bridge and node to upgrade atomically.",
  "bridge.frps.enabledLabel": "Run frps on this bridge",
  "bridge.frps.enabledHint":
    "Turn off on WyTunnel-only bridges so frps consumes 0 RAM and 0 CPU.",
  "bridge.frps.disabledBadge": "frps off",
  "bridge.frps.disabledHint":
    "frps is disabled for this bridge. Run the command below on the bridge host to stop it and free RAM/CPU:",
  "bridge.frps.enableCmdHint": "Run this command on the bridge host to start frps:",
  "bridge.frps.applyHost": "Apply frps on host",
  "bridge.frps.disableConfirm": "Stop frps on bridge {name}? Routes that use FRP will stop working.",
  "bridge.frps.applySuccess": "Bridge frps state updated on host",
  "bridge.route.wytunnel": "WyTunnel",

  // Topology online counters
  "ov.map.onlineCount": "{count} online",
  "ov.map.onlineTitle": "Online active keys (180s window, excluding probe keys)",
  "ov.map.activeKeysCount": " · {count} keys",

  // Manual server-change key update notices
  "keyCard.serverUpdateTitle": "Important server changes — update your key",
  "keyCard.serverUpdateBody":
    "Server settings have been updated. Re-download or copy your key and import it into AmneziaVPN.",
  "notifyKeyUpdate.button": "Notify key update",
  "notifyKeyUpdate.activeBadge": "Notice active",
  "notifyKeyUpdate.clear": "Clear notice",
  "notifyKeyUpdate.title": "Notify users to update their key",
  "notifyKeyUpdate.desc":
    "Active key cards will show a banner asking users to re-download their config. The notice clears automatically once the key owner downloads their key.",
  "notifyKeyUpdate.noteLabel": "Note for users (optional)",
  "notifyKeyUpdate.notePlaceholder": "E.g. updated DNS and exit routing",
  "notifyKeyUpdate.send": "Send notice",
  "notifyKeyUpdate.sentToast": "Notice sent ({count} active keys)",
  "notifyKeyUpdate.clearedToast": "Notice cleared",

  // Per-variant protocols & Exit IP auto-rotation
  "egress.variantProtocols": "Variant protocols",
  "egress.variantProtocolsInherit": "Inherit from node",
  "egress.autoRotateLabel": "Auto-rotate Exit IP on outage",
  "egress.autoRotateHint":
    "When this entry triggers a reachability outage alert, the panel automatically switches it to another active Exit IP from the selected pool. User keys do not need to be re-imported (requires Routed mode).",
  "egress.autoRotatePoolLabel": "Exit IP rotation pool",
  "egress.autoRotatePoolEmpty": "Select at least one Exit IP for the pool.",
  "egress.autoRotateRoutedWarning": "Auto-rotation only runs while the node is in Routed mode.",
  "egress.autoRotateBadge": "Auto-rotate ({count})",
  "egress.autoRotateLastAt": "Last auto-rotated: {time}",

  // Audit WyTunnel & key-update events
  "audit.exact.vpn_bridge.transport_updated": "Updated bridge transport settings",
  "audit.exact.vpn_bridge_route.transport_updated": "Changed bridge route transport",
  "audit.exact.node.key_update_notified": "Sent key update notice (node)",
  "audit.exact.node.key_update_notice_cleared": "Cleared key update notice (node)",
  "audit.exact.node.egress_key_update_notified": "Sent key update notice (Exit IP)",
  "audit.exact.node.egress_key_update_notice_cleared": "Cleared key update notice (Exit IP)",
  "audit.exact.node.endpoint_key_update_notified": "Sent key update notice (variant)",
  "audit.exact.node.endpoint_key_update_notice_cleared": "Cleared key update notice (variant)",
  "audit.exact.node.endpoint_egress_auto_rotated": "Auto-rotated variant Exit IP on outage",
} satisfies Record<keyof typeof ru, string>;

export const messages = { ru, en } as const;

export type Lang = keyof typeof messages;
export type MessageKey = keyof typeof ru;
