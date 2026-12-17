const {
    Client, GatewayIntentBits, Partials, EmbedBuilder, ActionRowBuilder,
    ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
    PermissionsBitField, ChannelType, StringSelectMenuBuilder,
    AttachmentBuilder, REST, Routes, SlashCommandBuilder
} = require('discord.js');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

process.on('unhandledRejection', (err) => {
    console.error('❌ Unhandled Rejection:', err);
});

process.on('uncaughtException', (err) => {
    console.error('❌ Unhandled Exception:', err);
});

// ================= إعدادات السيرفر =================
const CONFIG = {
    TOKEN: process.env.DISCORD_TOKEN || process.env.TOKEN,
    ADMIN_PREFIX: '!',
    GROUP_PREFIX: '+',

    // أسماء الكاتيجوري
    CAT_VOICE_NAME: 'ship groups',
    CAT_CHAT_NAME: 'ship group chat',
    CAT_LEADERBOARD_NAME: 'leaderbored group',
    CAT_TICKETS_NAME: 'tickets',

    // رتب الأدمنستريتر (تُقرأ بالاسم مباشرة من السيرفر)
    ADMIN_ROLE_NAMES: ['dev', 'right hand'],

    // آيديهات رتب الإدارة لتذاكر إنشاء القروب والاستدعاء (عدّلها لو حبيت)
    ROLE_HIGH_STAFF: 'ID_رتبة_High_Staff',
    ROLE_MANAGEMENT: 'ID_رتبة_Management'
};

if (!CONFIG.TOKEN) {
    console.error('❌ Missing DISCORD_TOKEN (or TOKEN) environment variable.');
    process.exit(1);
}

// ================= قاعدة البيانات المحلية =================
const DB_FILE = './database.json';
function loadDB() {
    if (!fs.existsSync(DB_FILE)) {
        fs.writeFileSync(DB_FILE, JSON.stringify({ groups: {}, jail: {} }, null, 2));
    }
    const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!data.groups) data.groups = {};
    if (!data.jail) data.jail = {};
    return data;
}
function saveDB(data) {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

function ensureGroupAnalytics(group) {
    if (!group.analytics) {
        group.analytics = {
            totalMessages: 0,
            voiceJoins: 0,
            voiceMinutes: 0,
            activeUsers: {},
            lbMessageId: null
        };
    }
    if (!group.analytics.activeUsers) group.analytics.activeUsers = {};
    return group.analytics;
}

function getUserStat(analytics, userId) {
    if (!analytics.activeUsers[userId]) {
        analytics.activeUsers[userId] = {
            messages: 0,
            voiceJoins: 0,
            voiceMinutes: 0
        };
    }
    return analytics.activeUsers[userId];
}

function calculateGroupScore(group) {
    const a = ensureGroupAnalytics(group);
    const activeCount = Object.values(a.activeUsers).filter(u => (u.messages || 0) > 0 || (u.voiceJoins || 0) > 0 || (u.voiceMinutes || 0) > 0).length;
    const score = (a.totalMessages || 0) * 2 + (a.voiceJoins || 0) * 5 + (a.voiceMinutes || 0) * 1 + activeCount * 10;
    return {
        score,
        totalMessages: a.totalMessages || 0,
        voiceJoins: a.voiceJoins || 0,
        voiceMinutes: a.voiceMinutes || 0,
        activeCount
    };
}

// تتبع دخول الفويس لحساب المرات والدقائق
const activeVoiceSessions = new Map(); // userId -> { groupName, joinedAt }

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates
    ],
    partials: [Partials.Channel, Partials.Message]
});

// ================= تعريف أوامر السلاش كوماند (/) =================
const slashCommands = [
    new SlashCommandBuilder()
        .setName('creategroup')
        .setDescription('إنشاء قروب جديد متكامل (شات + فويس + ليدربورد)')
        .addStringOption(opt => opt.setName('name').setDescription('اسم القروب').setRequired(true))
        .addUserOption(opt => opt.setName('leader').setDescription('مدير القروب').setRequired(true))
        .addUserOption(opt => opt.setName('deputy').setDescription('نائب مدير القروب').setRequired(false)),

    new SlashCommandBuilder()
        .setName('حذف-قروب')
        .setDescription('حذف قروب بالكامل من السيرفر وقاعدة البيانات')
        .addStringOption(opt => opt.setName('name').setDescription('اسم القروب المراد حذفه').setRequired(true)),

    new SlashCommandBuilder()
        .setName('لوحة-قروب')
        .setDescription('إرسال لوحة التحكم وطلبات الانضمام للقروبات'),

    new SlashCommandBuilder()
        .setName('تسجيل-قروب-قديم')
        .setDescription('ربط قروب موجود مسبقاً بنظام البوت')
        .addStringOption(opt => opt.setName('name').setDescription('اسم القروب').setRequired(true))
        .addUserOption(opt => opt.setName('leader').setDescription('مدير القروب').setRequired(true))
        .addChannelOption(opt => opt.setName('chat').setDescription('روم الشات الحالي').setRequired(true))
        .addChannelOption(opt => opt.setName('voice').setDescription('روم الفويس الحالي').setRequired(true))
        .addChannelOption(opt => opt.setName('leaderboard').setDescription('روم الليدربورد الحالي').setRequired(true)),

    new SlashCommandBuilder()
        .setName('ليد-بورد')
        .setDescription('عرض أكثر القروبات تفاعلاً وتجميعاً للنقاط'),

    new SlashCommandBuilder()
        .setName('تغيير-اسم-القروب')
        .setDescription('[للمدير] تغيير اسم القروب والرومات الخاصة به')
        .addStringOption(opt => opt.setName('new_name').setDescription('الاسم الجديد للقروب').setRequired(true)),

    new SlashCommandBuilder()
        .setName('اضافة-عضو-للقروب')
        .setDescription('[للمدير] إضافة عضو جديد ليتمكن من رؤية رومات القروب')
        .addUserOption(opt => opt.setName('member').setDescription('العضو المراد إضافته').setRequired(true)),

    new SlashCommandBuilder()
        .setName('طرد-عضو')
        .setDescription('[للمدير] طرد عضو من القروب وسحب صلاحيات الرومات منه')
        .addUserOption(opt => opt.setName('member').setDescription('العضو المراد طرده').setRequired(true)),

    new SlashCommandBuilder()
        .setName('سجن')
        .setDescription('[للمدير] منع عضو القروب من الكتابة والتحدث داخل القروب')
        .addUserOption(opt => opt.setName('member').setDescription('العضو').setRequired(true))
        .addStringOption(opt => opt.setName('reason').setDescription('السبب').setRequired(false)),

    new SlashCommandBuilder()
        .setName('تايم-اوت')
        .setDescription('[للمدير] إعطاء تايم اوت للعضو داخل رومات القروب فقط')
        .addUserOption(opt => opt.setName('member').setDescription('العضو').setRequired(true))
        .addIntegerOption(opt => opt.setName('minutes').setDescription('المدة بالدقائق').setRequired(true)),

    new SlashCommandBuilder()
        .setName('صلاحية-لعضو')
        .setDescription('[للمدير] إعطاء صلاحية إضافية (إرسال صور/روابط) لعضو في القروب')
        .addUserOption(opt => opt.setName('member').setDescription('العضو').setRequired(true)),

    new SlashCommandBuilder()
        .setName('قفل-الدردشة')
        .setDescription('[للمدير] قفل الكتابة في شات القروب عن الأعضاء'),

    new SlashCommandBuilder()
        .setName('فتح-الدردشة')
        .setDescription('[للمدير] فتح الكتابة في شات القروب للأعضاء'),

    new SlashCommandBuilder()
        .setName('تحديد-نائب-قروب')
        .setDescription('[للمدير] تعيين أو تغيير نائب مدير القروب')
        .addUserOption(opt => opt.setName('deputy').setDescription('النائب الجديد').setRequired(true)),

    new SlashCommandBuilder()
        .setName('استدعاء-اداري')
        .setDescription('[للمدير والنائب] استدعاء الإدارة لحل مشكلة في القروب')
        .addStringOption(opt => opt.setName('reason').setDescription('سبب الاستدعاء').setRequired(true))
].map(cmd => cmd.toJSON());

// ================= دوال التحقق والصلاحيات =================
function isAdmin(member) {
    if (!member) return false;
    if (member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;
    return member.roles.cache.some(role =>
        CONFIG.ADMIN_ROLE_NAMES.some(targetName => role.name.trim().toLowerCase() === targetName.toLowerCase())
    );
}

function getAdminRoleIds(guild) {
    return guild.roles.cache
        .filter(role => CONFIG.ADMIN_ROLE_NAMES.some(targetName => role.name.trim().toLowerCase() === targetName.toLowerCase()))
        .map(role => role.id);
}

function getUserGroup(db, userId, role = 'any') {
    for (const [gName, gData] of Object.entries(db.groups)) {
        if (role === 'leader' && gData.leaderId === userId) return { name: gName, data: gData };
        if (role === 'staff' && (gData.leaderId === userId || gData.deputyId === userId)) return { name: gName, data: gData };
        if (role === 'any' && (gData.leaderId === userId || gData.deputyId === userId || gData.members.includes(userId))) return { name: gName, data: gData };
    }
    return null;
}

function findGroupByChatId(db, channelId) {
    for (const [gName, gData] of Object.entries(db.groups)) {
        if (gData.chatId === channelId) return { name: gName, data: gData };
    }
    return null;
}

function findGroupByVoiceId(db, channelId) {
    for (const [gName, gData] of Object.entries(db.groups)) {
        if (gData.voiceId === channelId) return { name: gName, data: gData };
    }
    return null;
}

async function resolveUser(guild, arg) {
    if (!arg) return null;
    const mentionMatch = arg.match(/^<@!?(\d+)>$/);
    const userId = mentionMatch ? mentionMatch[1] : arg.replace(/\D/g, '');
    if (!userId) return null;
    const cached = guild.members.cache.get(userId);
    if (cached) return cached.user;
    const fetched = await guild.members.fetch(userId).catch(() => null);
    return fetched ? fetched.user : null;
}

function resolveChannel(guild, arg) {
    if (!arg) return null;
    const mentionMatch = arg.match(/^<#(\d+)>$/);
    const chId = mentionMatch ? mentionMatch[1] : arg.replace(/\D/g, '');
    return guild.channels.cache.get(chId) || null;
}

function resolvePanelImage() {
    const candidates = [
        'group-panel.png',
        'group-panel.jpg',
        'group-panel.png.jpg',
        'group-panel.jpeg',
        'group-panel.webp'
    ];
    for (const fileName of candidates) {
        const fullPath = path.join(__dirname, fileName);
        if (fs.existsSync(fullPath)) {
            return { fullPath, fileName };
        }
    }
    return null;
}

function buildGroupPanelPayload() {
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('btn_join_request')
            .setLabel('طلب انضمام')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('btn_list_groups')
            .setLabel('القروبات')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('btn_create_group_ticket')
            .setLabel('انشاء قروب')
            .setStyle(ButtonStyle.Secondary)
    );

    const img = resolvePanelImage();
    if (img) {
        const attachment = new AttachmentBuilder(img.fullPath, { name: img.fileName });
        const embed = new EmbedBuilder()
            .setColor('#1a1a1a')
            .setImage(`attachment://${img.fileName}`);
        return { embeds: [embed], files: [attachment], components: [row] };
    }

    const fallbackEmbed = new EmbedBuilder()
        .setColor('#1a1a1a')
        .setTitle('نظام القروبات')
        .setDescription('اختر الإجراء المطلوب من الأزرار بالأسفل.');
    return { embeds: [fallbackEmbed], components: [row] };
}

function buildGroupLeaderboardEmbed(groupName, groupData) {
    const stats = calculateGroupScore(groupData);
    const analytics = ensureGroupAnalytics(groupData);

    const topMembers = Object.entries(analytics.activeUsers)
        .map(([userId, u]) => ({
            userId,
            points: (u.messages || 0) * 2 + (u.voiceJoins || 0) * 5 + (u.voiceMinutes || 0),
            messages: u.messages || 0,
            voiceJoins: u.voiceJoins || 0,
            voiceMinutes: u.voiceMinutes || 0
        }))
        .sort((a, b) => b.points - a.points)
        .slice(0, 5);

    const topText = topMembers.length
        ? topMembers.map((m, idx) =>
            `**${idx + 1}.** <@${m.userId}> — **${m.points}** نقطة *(💬 ${m.messages} | 🎙️ ${m.voiceJoins} دخول / ${m.voiceMinutes}د)*`
        ).join('\n')
        : 'لا يوجد تفاعل مسجل بعد في هذا القروب.';

    return new EmbedBuilder()
        .setColor('#1a1a1a')
        .setTitle(`📊 تقرير ليدربورد قروب: ${groupName}`)
        .setDescription(
            `المدير: <@${groupData.leaderId}>${groupData.deputyId ? ` | النائب: <@${groupData.deputyId}>` : ''}\n` +
            `إجمالي نقاط القروب: **${stats.score}** نقطة`
        )
        .addFields(
            { name: '💬 عدد الرسائل', value: `**${stats.totalMessages}**`, inline: true },
            { name: '🎙️ دخول الفويسات', value: `**${stats.voiceJoins}** مرة *(⏱️ ${stats.voiceMinutes} د)*`, inline: true },
            { name: '👥 الأعضاء المتفاعلين', value: `**${stats.activeCount}** عضو`, inline: true },
            { name: '🏆 أبرز المتفاعلين في القروب', value: topText, inline: false }
        )
        .setTimestamp();
}

async function syncGroupLeaderboardChannel(guild, db, groupName) {
    const groupData = db.groups[groupName];
    if (!groupData || !groupData.lbId) return;

    const lbChannel = guild.channels.cache.get(groupData.lbId);
    if (!lbChannel || lbChannel.type !== ChannelType.GuildText) return;

    const analytics = ensureGroupAnalytics(groupData);
    const embed = buildGroupLeaderboardEmbed(groupName, groupData);

    try {
        if (analytics.lbMessageId) {
            const existingMsg = await lbChannel.messages.fetch(analytics.lbMessageId).catch(() => null);
            if (existingMsg) {
                await existingMsg.edit({ embeds: [embed] });
                return;
            }
        }
        const sentMsg = await lbChannel.send({ embeds: [embed] });
        analytics.lbMessageId = sentMsg.id;
        saveDB(db);
    } catch (err) {
        console.error('❌ Failed syncing group leaderboard channel:', err);
    }
}

function buildTopGroupsLeaderboardEmbed(guild, db) {
    const entries = Object.entries(db.groups).map(([name, data]) => ({
        name,
        data,
        stats: calculateGroupScore(data)
    }));

    if (entries.length === 0) {
        return new EmbedBuilder()
            .setColor('#1a1a1a')
            .setTitle('🏆 ليدربورد القروبات')
            .setDescription('لا توجد قروبات مسجلة حالياً.');
    }

    entries.sort((a, b) => b.stats.score - a.stats.score);
    const medals = ['🥇', '🥈', '🥉'];

    const lines = entries.slice(0, 10).map((item, index) => {
        const badge = medals[index] || `**${index + 1}.**`;
        return (
            `${badge} **${item.name}** — **${item.stats.score}** نقطة *(المدير: <@${item.data.leaderId}>)*\n` +
            `└ 💬 رسائل: **${item.stats.totalMessages}** | 🎙️ فويس: **${item.stats.voiceJoins}** (${item.stats.voiceMinutes}د) | 👥 متفاعلون: **${item.stats.activeCount}**`
        );
    });

    return new EmbedBuilder()
        .setColor('#1a1a1a')
        .setTitle(`🏆 ترتيب القروبات الأكثر تفاعلاً — ${guild.name}`)
        .setDescription(lines.join('\n\n'))
        .setFooter({ text: 'يتم احتساب النقاط من الرسائل ودخول الفويس وعدد الأعضاء المتفاعلين' })
        .setTimestamp();
}

// ================= تسجيل أوامر السلاش وتشغيل البوت =================
client.once('clientReady', async () => {
    console.log(`✅ Logged in as ${client.user.tag}`);
    const rest = new REST({ version: '10' }).setToken(CONFIG.TOKEN);
    try {
        const guild = client.guilds.cache.first();
        if (guild) {
            await rest.put(
                Routes.applicationGuildCommands(client.user.id, guild.id),
                { body: slashCommands }
            );
            console.log(`✅ Slash commands registered instantly for: ${guild.name}`);
        } else {
            await rest.put(
                Routes.applicationCommands(client.user.id),
                { body: slashCommands }
            );
            console.log('✅ Slash commands registered globally.');
        }
    } catch (error) {
        console.error('❌ Error registering slash commands:', error);
    }
});

// ================= تتبع الفويس لليدربورد =================
client.on('voiceStateUpdate', async (oldState, newState) => {
    const guild = newState.guild || oldState.guild;
    if (!guild) return;

    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;

    const db = loadDB();
    const oldGroup = oldState.channelId ? findGroupByVoiceId(db, oldState.channelId) : null;
    const newGroup = newState.channelId ? findGroupByVoiceId(db, newState.channelId) : null;

    // خروج من فويس قروب أو انتقال منه
    if (oldGroup && oldState.channelId !== newState.channelId) {
        const sessionKey = `${guild.id}:${member.id}`;
        const session = activeVoiceSessions.get(sessionKey);
        if (session && session.groupName === oldGroup.name) {
            const elapsedMinutes = Math.max(1, Math.round((Date.now() - session.joinedAt) / 60000));
            const analytics = ensureGroupAnalytics(oldGroup.data);
            analytics.voiceMinutes = (analytics.voiceMinutes || 0) + elapsedMinutes;
            const uStat = getUserStat(analytics, member.id);
            uStat.voiceMinutes = (uStat.voiceMinutes || 0) + elapsedMinutes;
            activeVoiceSessions.delete(sessionKey);
            saveDB(db);
            await syncGroupLeaderboardChannel(guild, db, oldGroup.name);
        }
    }

    // دخول إلى فويس قروب
    if (newGroup && oldState.channelId !== newState.channelId) {
        const analytics = ensureGroupAnalytics(newGroup.data);
        analytics.voiceJoins = (analytics.voiceJoins || 0) + 1;
        const uStat = getUserStat(analytics, member.id);
        uStat.voiceJoins = (uStat.voiceJoins || 0) + 1;

        activeVoiceSessions.set(`${guild.id}:${member.id}`, {
            groupName: newGroup.name,
            joinedAt: Date.now()
        });

        saveDB(db);
        await syncGroupLeaderboardChannel(guild, db, newGroup.name);
    }
});

// ================= دوال تنفيذ الأوامر المشتركة بين السلاش والرسائل =================
async function handleCreateGroup(guild, db, groupName, leader, deputy) {
    if (db.groups[groupName]) {
        return { ok: false, message: 'يوجد قروب بهذا الاسم بالفعل.' };
    }

    const catVoice = guild.channels.cache.find(c => c.name.toLowerCase().includes(CONFIG.CAT_VOICE_NAME.toLowerCase()) && c.type === ChannelType.GuildCategory);
    const catChat = guild.channels.cache.find(c => c.name.toLowerCase() === CONFIG.CAT_CHAT_NAME.toLowerCase() && c.type === ChannelType.GuildCategory);
    const catLb = guild.channels.cache.find(c => c.name.toLowerCase().includes('leader') && c.name.toLowerCase().includes('group') && c.type === ChannelType.GuildCategory);

    const adminRoleIds = getAdminRoleIds(guild);
    const baseOverwrites = [
        { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
        ...adminRoleIds.map(roleId => ({
            id: roleId,
            allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ManageChannels]
        })),
        {
            id: leader.id,
            allow: [
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
                PermissionsBitField.Flags.Connect,
                PermissionsBitField.Flags.Speak,
                PermissionsBitField.Flags.MuteMembers,
                PermissionsBitField.Flags.DeafenMembers,
                PermissionsBitField.Flags.MoveMembers
            ]
        }
    ];

    if (deputy) {
        baseOverwrites.push({
            id: deputy.id,
            allow: [
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
                PermissionsBitField.Flags.Connect,
                PermissionsBitField.Flags.Speak,
                PermissionsBitField.Flags.MuteMembers,
                PermissionsBitField.Flags.DeafenMembers,
                PermissionsBitField.Flags.MoveMembers
            ]
        });
    }

    const chatChannel = await guild.channels.create({
        name: `${groupName}・chat`,
        type: ChannelType.GuildText,
        parent: catChat ? catChat.id : null,
        permissionOverwrites: baseOverwrites
    });

    const voiceChannel = await guild.channels.create({
        name: groupName,
        type: ChannelType.GuildVoice,
        parent: catVoice ? catVoice.id : null,
        permissionOverwrites: baseOverwrites
    });

    const lbChannel = await guild.channels.create({
        name: `leaderboard-group-${groupName}`,
        type: ChannelType.GuildText,
        parent: catLb ? catLb.id : null,
        permissionOverwrites: [
            ...baseOverwrites,
            { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] }
        ]
    });

    db.groups[groupName] = {
        leaderId: leader.id,
        deputyId: deputy ? deputy.id : null,
        members: [leader.id, ...(deputy ? [deputy.id] : [])],
        chatId: chatChannel.id,
        voiceId: voiceChannel.id,
        lbId: lbChannel.id,
        stats: {},
        analytics: {
            totalMessages: 0,
            voiceJoins: 0,
            voiceMinutes: 0,
            activeUsers: {},
            lbMessageId: null
        }
    };
    saveDB(db);
    await syncGroupLeaderboardChannel(guild, db, groupName);

    return { ok: true, message: `تم إنشاء قروب **${groupName}** بنجاح وتعيين <@${leader.id}> مديراً له.` };
}

// ================= استقبال أوامر الرسائل (! و +) وتتبع الرسائل =================
client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;

    const db = loadDB();
    const guild = message.guild;

    // تتبع رسائل شات القروب تلقائياً لليدربورد
    const chatGroup = findGroupByChatId(db, message.channel.id);
    if (chatGroup) {
        const analytics = ensureGroupAnalytics(chatGroup.data);
        analytics.totalMessages = (analytics.totalMessages || 0) + 1;
        const uStat = getUserStat(analytics, message.author.id);
        uStat.messages = (uStat.messages || 0) + 1;
        saveDB(db);
        if (analytics.totalMessages % 3 === 0 || !analytics.lbMessageId) {
            await syncGroupLeaderboardChannel(guild, db, chatGroup.name);
        }
    }

    const content = message.content.trim();

    // ---------------- 1. أوامر الأدمنستريتر بالبادئة (!) ----------------
    if (content.startsWith(CONFIG.ADMIN_PREFIX)) {
        const withoutPrefix = content.slice(CONFIG.ADMIN_PREFIX.length).trim();
        const [cmdRaw, ...args] = withoutPrefix.split(/\s+/);
        const cmd = (cmdRaw || '').toLowerCase();

        if (cmd === 'ليد-بورد' || cmd === 'ليد_بورد' || cmd === 'ليدبورد') {
            const embed = buildTopGroupsLeaderboardEmbed(guild, db);
            return message.reply({ embeds: [embed] });
        }

        const adminCommands = [
            'creategroup',
            'حذف-قروب', 'حذف_قروب',
            'لوحة-قروب', 'لوحة_قروب',
            'تسجيل-قروب-قديم', 'تسجيل_قروب_قديم'
        ];
        if (!adminCommands.includes(cmd)) return;

        if (!isAdmin(message.member)) {
            return message.reply('هذا الأمر مخصص لرتبة dev و right hand والأدمنستريتر فقط.');
        }

        if (cmd === 'creategroup') {
            const groupName = args[0];
            const leader = await resolveUser(guild, args[1]);
            const deputy = args[2] ? await resolveUser(guild, args[2]) : null;

            if (!groupName || !leader) {
                return message.reply('الاستخدام الصحيح: `!creategroup اسم_القروب @المدير [@النائب]`');
            }

            const res = await handleCreateGroup(guild, db, groupName, leader, deputy);
            return message.reply(res.message);
        }

        if (cmd === 'حذف-قروب' || cmd === 'حذف_قروب') {
            const name = args.join(' ').trim();
            if (!name) return message.reply('الاستخدام الصحيح: `!حذف-قروب اسم_القروب`');

            const group = db.groups[name];
            if (!group) return message.reply('لم يتم العثور على قروب بهذا الاسم.');

            for (const chId of [group.chatId, group.voiceId, group.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) await ch.delete().catch(() => {});
            }
            delete db.groups[name];
            saveDB(db);

            return message.reply(`تم حذف قروب **${name}** وروماته بالكامل.`);
        }

        if (cmd === 'تسجيل-قروب-قديم' || cmd === 'تسجيل_قروب_قديم') {
            const name = args[0];
            const leader = await resolveUser(guild, args[1]);
            const chat = resolveChannel(guild, args[2]);
            const voice = resolveChannel(guild, args[3]);
            const lb = resolveChannel(guild, args[4]);

            if (!name || !leader || !chat || !voice || !lb) {
                return message.reply('الاستخدام الصحيح: `!تسجيل-قروب-قديم الاسم @المدير #الشات #الفويس #الليدربورد`');
            }

            db.groups[name] = {
                leaderId: leader.id,
                deputyId: null,
                members: [leader.id],
                chatId: chat.id,
                voiceId: voice.id,
                lbId: lb.id,
                stats: {},
                analytics: {
                    totalMessages: 0,
                    voiceJoins: 0,
                    voiceMinutes: 0,
                    activeUsers: {},
                    lbMessageId: null
                }
            };
            saveDB(db);
            await syncGroupLeaderboardChannel(guild, db, name);

            return message.reply(`تم ربط القروب القديم **${name}** بنظام البوت بنجاح.`);
        }

        if (cmd === 'لوحة-قروب' || cmd === 'لوحة_قروب') {
            const payload = buildGroupPanelPayload();
            await message.channel.send(payload);
            return;
        }
    }

    // ---------------- 2. أوامر مدير القروب والنائب بالبادئة (+) ----------------
    if (content.startsWith(CONFIG.GROUP_PREFIX)) {
        const withoutPrefix = content.slice(CONFIG.GROUP_PREFIX.length).trim();
        const [cmdRaw, ...args] = withoutPrefix.split(/\s+/);
        const cmd = (cmdRaw || '').toLowerCase();

        if (cmd === 'استدعاء-اداري' || cmd === 'استدعاء_اداري') {
            const userGroup = getUserGroup(db, message.author.id, 'staff');
            if (!userGroup) return message.reply('هذا الأمر متاح لمدير القروب أو النائب فقط.');

            const reason = args.join(' ').trim();
            if (!reason) return message.reply('الاستخدام الصحيح: `+استدعاء-اداري السبب`');

            const chatCh = guild.channels.cache.get(userGroup.data.chatId);
            if (chatCh) {
                await chatCh.send({
                    content: `<@&${CONFIG.ROLE_HIGH_STAFF}> <@&${CONFIG.ROLE_MANAGEMENT}>\nتم استدعاء الإدارة بواسطة <@${message.author.id}> في قروب **${userGroup.name}**.\n**السبب:** ${reason}`
                });
            }
            return message.reply('تم إرسال نداء للإدارة بنجاح.');
        }

        const leaderCommands = [
            'تغيير-اسم-القروب', 'تغيير_اسم_القروب',
            'اضافة-عضو-للقروب', 'اضافة_عضو_للقروب',
            'طرد-عضو', 'طرد_عضو',
            'سجن',
            'تايم-اوت', 'تايم_اوت',
            'صلاحية-لعضو', 'صلاحية_لعضو',
            'قفل-الدردشة', 'قفل_الدردشة',
            'فتح-الدردشة', 'فتح_الدردشة',
            'تحديد-نائب-قروب', 'تحديد_نائب_قروب'
        ];
        if (!leaderCommands.includes(cmd)) return;

        const userGroup = getUserGroup(db, message.author.id, 'leader');
        if (!userGroup) {
            return message.reply('هذا الأمر متاح لمدير القروب فقط.');
        }

        const { name: oldName, data } = userGroup;

        if (cmd === 'تغيير-اسم-القروب' || cmd === 'تغيير_اسم_القروب') {
            const newName = args.join(' ').trim();
            if (!newName) return message.reply('الاستخدام الصحيح: `+تغيير-اسم-القروب الاسم_الجديد`');

            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);
            const lbCh = guild.channels.cache.get(data.lbId);

            if (chatCh) await chatCh.setName(`${newName}・chat`);
            if (voiceCh) await voiceCh.setName(newName);
            if (lbCh) await lbCh.setName(`leaderboard-group-${newName}`);

            db.groups[newName] = data;
            delete db.groups[oldName];
            saveDB(db);
            await syncGroupLeaderboardChannel(guild, db, newName);

            return message.reply(`تم تغيير اسم القروب من **${oldName}** إلى **${newName}**.`);
        }

        if (cmd === 'اضافة-عضو-للقروب' || cmd === 'اضافة_عضو_للقروب') {
            const target = await resolveUser(guild, args[0]);
            if (!target) return message.reply('الاستخدام الصحيح: `+اضافة-عضو-للقروب @العضو`');

            if (!data.members.includes(target.id)) {
                data.members.push(target.id);
                saveDB(db);
            }

            for (const chId of [data.chatId, data.voiceId, data.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) {
                    await ch.permissionOverwrites.edit(target.id, {
                        ViewChannel: true,
                        SendMessages: chId === data.lbId ? false : true,
                        Connect: true,
                        Speak: true
                    });
                }
            }
            return message.reply(`تمت إضافة <@${target.id}> إلى قروب **${oldName}** بنجاح.`);
        }

        if (cmd === 'طرد-عضو' || cmd === 'طرد_عضو') {
            const target = await resolveUser(guild, args[0]);
            if (!target) return message.reply('الاستخدام الصحيح: `+طرد-عضو @العضو`');
            if (target.id === data.leaderId) return message.reply('لا يمكنك طرد نفسك.');

            data.members = data.members.filter(id => id !== target.id);
            if (data.deputyId === target.id) data.deputyId = null;
            saveDB(db);

            for (const chId of [data.chatId, data.voiceId, data.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) await ch.permissionOverwrites.delete(target.id).catch(() => {});
            }

            const memberObj = await guild.members.fetch(target.id).catch(() => null);
            if (memberObj && memberObj.voice.channelId === data.voiceId) {
                await memberObj.voice.disconnect().catch(() => {});
            }

            return message.reply(`تم طرد <@${target.id}> من قروب **${oldName}** وإخفاء الرومات عنه.`);
        }

        if (cmd === 'سجن') {
            const target = await resolveUser(guild, args[0]);
            if (!target) return message.reply('الاستخدام الصحيح: `+سجن @العضو [السبب]`');

            const reason = args.slice(1).join(' ').trim();
            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);

            if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false });
            if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Speak: false });

            return message.reply(`تم سجن <@${target.id}> داخل القروب (منع الكتابة والتحدث)${reason ? ` — السبب: ${reason}` : ''}.`);
        }

        if (cmd === 'تايم-اوت' || cmd === 'تايم_اوت') {
            const target = await resolveUser(guild, args[0]);
            const minutes = parseInt(args[1], 10);
            if (!target || !minutes || minutes <= 0) {
                return message.reply('الاستخدام الصحيح: `+تايم-اوت @العضو المدة_بالدقائق`');
            }

            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);

            if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false });
            if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Connect: false, Speak: false });

            setTimeout(async () => {
                if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: true }).catch(() => {});
                if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Connect: true, Speak: true }).catch(() => {});
            }, minutes * 60 * 1000);

            return message.reply(`تم إعطاء <@${target.id}> تايم اوت داخل القروب لمدة **${minutes}** دقيقة.`);
        }

        if (cmd === 'صلاحية-لعضو' || cmd === 'صلاحية_لعضو') {
            const target = await resolveUser(guild, args[0]);
            if (!target) return message.reply('الاستخدام الصحيح: `+صلاحية-لعضو @العضو`');

            const chatCh = guild.channels.cache.get(data.chatId);
            if (chatCh) {
                await chatCh.permissionOverwrites.edit(target.id, {
                    AttachFiles: true,
                    EmbedLinks: true,
                    ManageMessages: true
                });
            }
            return message.reply(`تم منح <@${target.id}> صلاحيات إضافية في شات القروب.`);
        }

        if (cmd === 'قفل-الدردشة' || cmd === 'قفل_الدردشة' || cmd === 'فتح-الدردشة' || cmd === 'فتح_الدردشة') {
            const isLock = cmd.startsWith('قفل');
            const chatCh = guild.channels.cache.get(data.chatId);

            if (chatCh) {
                for (const mId of data.members) {
                    if (mId !== data.leaderId && mId !== data.deputyId) {
                        await chatCh.permissionOverwrites.edit(mId, { SendMessages: !isLock }).catch(() => {});
                    }
                }
            }
            return message.reply(isLock ? 'تم قفل الدردشة عن أعضاء القروب.' : 'تم فتح الدردشة لأعضاء القروب.');
        }

        if (cmd === 'تحديد-نائب-قروب' || cmd === 'تحديد_نائب_قروب') {
            const deputy = await resolveUser(guild, args[0]);
            if (!deputy) return message.reply('الاستخدام الصحيح: `+تحديد-نائب-قروب @النائب`');

            data.deputyId = deputy.id;
            if (!data.members.includes(deputy.id)) data.members.push(deputy.id);
            saveDB(db);

            const voiceCh = guild.channels.cache.get(data.voiceId);
            if (voiceCh) {
                await voiceCh.permissionOverwrites.edit(deputy.id, {
                    ViewChannel: true,
                    Connect: true,
                    Speak: true,
                    MuteMembers: true,
                    DeafenMembers: true,
                    MoveMembers: true
                });
            }
            for (const chId of [data.chatId, data.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) await ch.permissionOverwrites.edit(deputy.id, { ViewChannel: true, SendMessages: chId === data.chatId });
            }

            return message.reply(`تم تعيين <@${deputy.id}> نائباً لمدير قروب **${oldName}**.`);
        }
    }
});

// ================= التعامل مع أوامر السلاش والأزرار والنماذج =================
client.on('interactionCreate', async interaction => {
    const db = loadDB();
    const guild = interaction.guild;
    if (!guild) return;

    if (interaction.isChatInputCommand()) {
        const { commandName } = interaction;

        if (commandName === 'ليد-بورد') {
            const embed = buildTopGroupsLeaderboardEmbed(guild, db);
            return interaction.reply({ embeds: [embed] });
        }

        if (commandName === 'creategroup') {
            if (!isAdmin(interaction.member)) {
                return interaction.reply({ content: 'هذا الأمر مخصص لرتبة dev و right hand والأدمنستريتر فقط.', ephemeral: true });
            }
            await interaction.deferReply({ ephemeral: true });
            const groupName = interaction.options.getString('name');
            const leader = interaction.options.getUser('leader');
            const deputy = interaction.options.getUser('deputy');
            const res = await handleCreateGroup(guild, db, groupName, leader, deputy);
            return interaction.editReply(res.message);
        }

        if (commandName === 'حذف-قروب') {
            if (!isAdmin(interaction.member)) return interaction.reply({ content: 'هذا الأمر لرتبة dev و right hand والأدمنستريتر فقط.', ephemeral: true });
            const name = interaction.options.getString('name');
            const group = db.groups[name];
            if (!group) return interaction.reply({ content: 'لم يتم العثور على قروب بهذا الاسم.', ephemeral: true });

            await interaction.deferReply({ ephemeral: true });
            for (const chId of [group.chatId, group.voiceId, group.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) await ch.delete().catch(() => {});
            }
            delete db.groups[name];
            saveDB(db);
            return interaction.editReply(`تم حذف قروب **${name}** وروماته بالكامل.`);
        }

        if (commandName === 'لوحة-قروب') {
            if (!isAdmin(interaction.member)) return interaction.reply({ content: 'هذا الأمر لرتبة dev و right hand والأدمنستريتر فقط.', ephemeral: true });
            const payload = buildGroupPanelPayload();
            await interaction.channel.send(payload);
            return interaction.reply({ content: 'تم إرسال لوحة القروبات بنجاح.', ephemeral: true });
        }

        if (commandName === 'تسجيل-قروب-قديم') {
            if (!isAdmin(interaction.member)) return interaction.reply({ content: 'غير مصرح لك.', ephemeral: true });
            const name = interaction.options.getString('name');
            const leader = interaction.options.getUser('leader');
            const chat = interaction.options.getChannel('chat');
            const voice = interaction.options.getChannel('voice');
            const lb = interaction.options.getChannel('leaderboard');

            db.groups[name] = {
                leaderId: leader.id,
                deputyId: null,
                members: [leader.id],
                chatId: chat.id,
                voiceId: voice.id,
                lbId: lb.id,
                stats: {},
                analytics: {
                    totalMessages: 0,
                    voiceJoins: 0,
                    voiceMinutes: 0,
                    activeUsers: {},
                    lbMessageId: null
                }
            };
            saveDB(db);
            await syncGroupLeaderboardChannel(guild, db, name);
            return interaction.reply({ content: `تم ربط القروب القديم **${name}** بنظام البوت بنجاح.`, ephemeral: true });
        }

        if (commandName === 'استدعاء-اداري') {
            const userGroup = getUserGroup(db, interaction.user.id, 'staff');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب أو النائب فقط.', ephemeral: true });
            const reason = interaction.options.getString('reason');
            const chatCh = guild.channels.cache.get(userGroup.data.chatId);
            if (chatCh) {
                await chatCh.send({
                    content: `<@&${CONFIG.ROLE_HIGH_STAFF}> <@&${CONFIG.ROLE_MANAGEMENT}>\nتم استدعاء الإدارة بواسطة <@${interaction.user.id}> في قروب **${userGroup.name}**.\n**السبب:** ${reason}`
                });
            }
            return interaction.reply({ content: 'تم إرسال نداء للإدارة بنجاح.', ephemeral: true });
        }

        const userGroup = getUserGroup(db, interaction.user.id, 'leader');
        if (!userGroup) {
            return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });
        }
        const { name: oldName, data } = userGroup;

        if (commandName === 'تغيير-اسم-القروب') {
            const newName = interaction.options.getString('new_name');
            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);
            const lbCh = guild.channels.cache.get(data.lbId);
            if (chatCh) await chatCh.setName(`${newName}・chat`);
            if (voiceCh) await voiceCh.setName(newName);
            if (lbCh) await lbCh.setName(`leaderboard-group-${newName}`);
            db.groups[newName] = data;
            delete db.groups[oldName];
            saveDB(db);
            await syncGroupLeaderboardChannel(guild, db, newName);
            return interaction.reply({ content: `تم تغيير اسم القروب من **${oldName}** إلى **${newName}**.`, ephemeral: true });
        }

        if (commandName === 'اضافة-عضو-للقروب') {
            const target = interaction.options.getUser('member');
            if (!data.members.includes(target.id)) {
                data.members.push(target.id);
                saveDB(db);
            }
            for (const chId of [data.chatId, data.voiceId, data.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) {
                    await ch.permissionOverwrites.edit(target.id, {
                        ViewChannel: true,
                        SendMessages: chId === data.lbId ? false : true,
                        Connect: true,
                        Speak: true
                    });
                }
            }
            return interaction.reply({ content: `تمت إضافة <@${target.id}> إلى قروب **${oldName}** بنجاح.` });
        }

        if (commandName === 'طرد-عضو') {
            const target = interaction.options.getUser('member');
            if (target.id === data.leaderId) return interaction.reply({ content: 'لا يمكنك طرد نفسك.', ephemeral: true });
            data.members = data.members.filter(id => id !== target.id);
            if (data.deputyId === target.id) data.deputyId = null;
            saveDB(db);
            for (const chId of [data.chatId, data.voiceId, data.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) await ch.permissionOverwrites.delete(target.id).catch(() => {});
            }
            const memberObj = await guild.members.fetch(target.id).catch(() => null);
            if (memberObj && memberObj.voice.channelId === data.voiceId) {
                await memberObj.voice.disconnect().catch(() => {});
            }
            return interaction.reply({ content: `تم طرد <@${target.id}> من قروب **${oldName}** وإخفاء الرومات عنه.` });
        }

        if (commandName === 'سجن') {
            const target = interaction.options.getUser('member');
            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);
            if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false });
            if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Speak: false });
            return interaction.reply({ content: `تم سجن <@${target.id}> داخل القروب (منع الكتابة والتحدث).` });
        }

        if (commandName === 'تايم-اوت') {
            const target = interaction.options.getUser('member');
            const minutes = interaction.options.getInteger('minutes');
            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);
            if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false });
            if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Connect: false, Speak: false });
            setTimeout(async () => {
                if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: true }).catch(() => {});
                if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Connect: true, Speak: true }).catch(() => {});
            }, minutes * 60 * 1000);
            return interaction.reply({ content: `تم إعطاء <@${target.id}> تايم اوت داخل القروب لمدة **${minutes}** دقيقة.` });
        }

        if (commandName === 'صلاحية-لعضو') {
            const target = interaction.options.getUser('member');
            const chatCh = guild.channels.cache.get(data.chatId);
            if (chatCh) {
                await chatCh.permissionOverwrites.edit(target.id, {
                    AttachFiles: true,
                    EmbedLinks: true,
                    ManageMessages: true
                });
            }
            return interaction.reply({ content: `تم منح <@${target.id}> صلاحيات إضافية في شات القروب.` });
        }

        if (commandName === 'قفل-الدردشة' || commandName === 'فتح-الدردشة') {
            const isLock = commandName === 'قفل-الدردشة';
            const chatCh = guild.channels.cache.get(data.chatId);
            if (chatCh) {
                for (const mId of data.members) {
                    if (mId !== data.leaderId && mId !== data.deputyId) {
                        await chatCh.permissionOverwrites.edit(mId, { SendMessages: !isLock }).catch(() => {});
                    }
                }
            }
            return interaction.reply({ content: isLock ? 'تم قفل الدردشة عن أعضاء القروب.' : 'تم فتح الدردشة لأعضاء القروب.' });
        }

        if (commandName === 'تحديد-نائب-قروب') {
            const deputy = interaction.options.getUser('deputy');
            data.deputyId = deputy.id;
            if (!data.members.includes(deputy.id)) data.members.push(deputy.id);
            saveDB(db);
            const voiceCh = guild.channels.cache.get(data.voiceId);
            if (voiceCh) {
                await voiceCh.permissionOverwrites.edit(deputy.id, {
                    ViewChannel: true,
                    Connect: true,
                    Speak: true,
                    MuteMembers: true,
                    DeafenMembers: true,
                    MoveMembers: true
                });
            }
            for (const chId of [data.chatId, data.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) await ch.permissionOverwrites.edit(deputy.id, { ViewChannel: true, SendMessages: chId === data.chatId });
            }
            return interaction.reply({ content: `تم تعيين <@${deputy.id}> نائباً لمدير قروب **${oldName}**.` });
        }
    }

    if (interaction.isButton()) {
        const { customId } = interaction;

        if (customId === 'btn_list_groups') {
            const groupNames = Object.keys(db.groups);
            if (groupNames.length === 0) {
                return interaction.reply({ content: 'لا توجد قروبات مسجلة حالياً.', ephemeral: true });
            }

            const listText = groupNames.map((gName, index) => {
                const g = db.groups[gName];
                const st = calculateGroupScore(g);
                return `**${index + 1}. ${gName}** — **${st.score}** نقطة\nالمدير: <@${g.leaderId}> | الأعضاء: ${g.members.length} | الرسائل: ${st.totalMessages}`;
            }).join('\n\n');

            const embed = new EmbedBuilder()
                .setColor('#1a1a1a')
                .setTitle('قائمة القروبات المتاحة في السيرفر')
                .setDescription(listText);

            return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        if (customId === 'btn_join_request') {
            const groupNames = Object.keys(db.groups);
            if (groupNames.length === 0) {
                return interaction.reply({ content: 'لا توجد قروبات متاحة للتقديم حالياً.', ephemeral: true });
            }

            const selectMenu = new StringSelectMenuBuilder()
                .setCustomId('select_group_to_join')
                .setPlaceholder('اختر القروب الذي ترغب بالانضمام إليه')
                .addOptions(
                    groupNames.map(name => ({
                        label: name,
                        value: name,
                        description: `التقديم للانضمام إلى قروب ${name}`
                    }))
                );

            const row = new ActionRowBuilder().addComponents(selectMenu);
            return interaction.reply({ content: 'حدد القروب المطلوب:', components: [row], ephemeral: true });
        }

        if (customId.startsWith('accept_req_') || customId.startsWith('reject_req_')) {
            const parts = customId.split('_');
            const action = parts[0];
            const applicantId = parts[2];
            const groupName = parts.slice(3).join('_');

            const group = db.groups[groupName];
            if (!group) return interaction.reply({ content: 'هذا القروب لم يعد موجوداً.', ephemeral: true });

            if (interaction.user.id !== group.leaderId && interaction.user.id !== group.deputyId) {
                return interaction.reply({ content: 'فقط مدير القروب أو نائبه يمكنهم قبول أو رفض الطلبات.', ephemeral: true });
            }

            const applicant = await guild.members.fetch(applicantId).catch(() => null);
            if (!applicant) return interaction.reply({ content: 'العضو غادر السيرفر.', ephemeral: true });

            if (action === 'accept') {
                if (!group.members.includes(applicantId)) {
                    group.members.push(applicantId);
                    saveDB(db);
                }

                for (const chId of [group.chatId, group.voiceId, group.lbId]) {
                    const ch = guild.channels.cache.get(chId);
                    if (ch) {
                        await ch.permissionOverwrites.edit(applicantId, {
                            ViewChannel: true,
                            SendMessages: chId === group.lbId ? false : true,
                            Connect: true,
                            Speak: true
                        });
                    }
                }

                try {
                    await applicant.send(`تم موافقة على طلبك والانضمام الي قروب **${groupName}**`);
                } catch (err) {
                    const chatCh = guild.channels.cache.get(group.chatId);
                    if (chatCh) {
                        await chatCh.send(`<@${applicantId}> تم موافقه طلبك للانضمام منور 🤍`);
                    }
                }

                await interaction.update({ content: `تم قبول طلب <@${applicantId}> بواسطة <@${interaction.user.id}>.`, components: [] });
            } else {
                try {
                    await applicant.send(`تم رفض طلبك للانضمام الي القروب **${groupName}**`);
                } catch (err) {}

                await interaction.update({ content: `تم رفض طلب <@${applicantId}> بواسطة <@${interaction.user.id}>.`, components: [] });
            }
        }

        if (customId === 'btn_create_group_ticket') {
            const catTickets = guild.channels.cache.find(c => c.name.toLowerCase().includes('ticket') && c.type === ChannelType.GuildCategory);
            const adminRoleIds = getAdminRoleIds(guild);

            const ticketChannel = await guild.channels.create({
                name: `group-req-${interaction.user.username}`,
                type: ChannelType.GuildText,
                parent: catTickets ? catTickets.id : null,
                permissionOverwrites: [
                    { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
                    { id: interaction.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
                    { id: CONFIG.ROLE_HIGH_STAFF, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
                    { id: CONFIG.ROLE_MANAGEMENT, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
                    ...adminRoleIds.map(roleId => ({
                        id: roleId,
                        allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages]
                    }))
                ]
            });

            const embed = new EmbedBuilder()
                .setColor('#1a1a1a')
                .setTitle('تذكرة طلب إنشاء قروب')
                .setDescription(`صاحب الطلب: <@${interaction.user.id}>\nيرجى انتظار استلام التذكرة من قبل الإدارة.`);

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`ticket_claim_${interaction.user.id}`)
                    .setLabel('استلام')
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId(`ticket_close_${interaction.user.id}`)
                    .setLabel('اغلاق الصفحة')
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId('ticket_delete')
                    .setLabel('حذف')
                    .setStyle(ButtonStyle.Secondary)
            );

            await ticketChannel.send({
                content: `<@&${CONFIG.ROLE_HIGH_STAFF}> <@&${CONFIG.ROLE_MANAGEMENT}> | <@${interaction.user.id}>`,
                embeds: [embed],
                components: [row]
            });

            return interaction.reply({ content: `تم فتح تذكرتك بنجاح: <#${ticketChannel.id}>`, ephemeral: true });
        }

        if (customId.startsWith('ticket_claim_')) {
            const isStaff = interaction.member.roles.cache.has(CONFIG.ROLE_HIGH_STAFF) ||
                            interaction.member.roles.cache.has(CONFIG.ROLE_MANAGEMENT) ||
                            isAdmin(interaction.member);
            if (!isStaff) return interaction.reply({ content: 'هذا الزر للإدارة فقط.', ephemeral: true });

            await interaction.reply({ content: `تم استلام التذكرة بواسطة الإداري <@${interaction.user.id}>.` });
        }

        if (customId.startsWith('ticket_close_')) {
            const openerId = customId.split('_')[2];
            await interaction.channel.permissionOverwrites.edit(openerId, { ViewChannel: false });
            await interaction.reply({ content: 'تم إغلاق الصفحة وإخفاء التذكرة عن العضو (ظاهرة للإدارة فقط).' });
        }

        if (customId === 'ticket_delete') {
            await interaction.reply({ content: 'جاري حذف التذكرة خلال 3 ثوانٍ...' });
            setTimeout(() => interaction.channel.delete().catch(() => {}), 3000);
        }
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'select_group_to_join') {
        const selectedGroup = interaction.values[0];

        const modal = new ModalBuilder()
            .setCustomId(`modal_join_${selectedGroup}`)
            .setTitle(`طلب انضمام: ${selectedGroup}`);

        const nameInput = new TextInputBuilder()
            .setCustomId('inp_name')
            .setLabel('الاسم')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        const ageInput = new TextInputBuilder()
            .setCustomId('inp_age')
            .setLabel('العمر')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        const reasonInput = new TextInputBuilder()
            .setCustomId('inp_reason')
            .setLabel('سبب الانضمام')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true);

        const micInput = new TextInputBuilder()
            .setCustomId('inp_mic')
            .setLabel('هل تقدر تفتح مايك؟')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        const sourceInput = new TextInputBuilder()
            .setCustomId('inp_source')
            .setLabel('كيف عرفت القروب؟')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        modal.addComponents(
            new ActionRowBuilder().addComponents(nameInput),
            new ActionRowBuilder().addComponents(ageInput),
            new ActionRowBuilder().addComponents(reasonInput),
            new ActionRowBuilder().addComponents(micInput),
            new ActionRowBuilder().addComponents(sourceInput)
        );

        await interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('modal_join_')) {
        const groupName = interaction.customId.replace('modal_join_', '');
        const group = db.groups[groupName];

        if (!group) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });

        const name = interaction.fields.getTextInputValue('inp_name');
        const age = interaction.fields.getTextInputValue('inp_age');
        const reason = interaction.fields.getTextInputValue('inp_reason');
        const mic = interaction.fields.getTextInputValue('inp_mic');
        const source = interaction.fields.getTextInputValue('inp_source');

        const embed = new EmbedBuilder()
            .setColor('#1a1a1a')
            .setTitle(`طلب انضمام جديد إلى قروب ${groupName}`)
            .setDescription(`مقدم الطلب: <@${interaction.user.id}>`)
            .addFields(
                { name: 'الاسم', value: name, inline: true },
                { name: 'العمر', value: age, inline: true },
                { name: 'هل تقدر تفتح مايك؟', value: mic, inline: true },
                { name: 'كيف عرفت القروب؟', value: source, inline: false },
                { name: 'سبب الانضمام', value: reason, inline: false }
            );

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`accept_req_${interaction.user.id}_${groupName}`)
                .setLabel('تاكيد')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(`reject_req_${interaction.user.id}_${groupName}`)
                .setLabel('رفض')
                .setStyle(ButtonStyle.Secondary)
        );

        const chatCh = guild.channels.cache.get(group.chatId);
        if (chatCh) {
            const mentions = `<@${group.leaderId}> ${group.deputyId ? `<@${group.deputyId}>` : ''}`;
            await chatCh.send({ content: mentions, embeds: [embed], components: [row] });
        }

        return interaction.reply({ content: `تم إرسال طلب انضمامك إلى قروب **${groupName}** بنجاح، سيتم الرد عليك قريباً.`, ephemeral: true });
    }
});

client.login(CONFIG.TOKEN);
