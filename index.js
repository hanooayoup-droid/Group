const {
    Client, GatewayIntentBits, Partials, EmbedBuilder, ActionRowBuilder,
    ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
    PermissionsBitField, ChannelType, StringSelectMenuBuilder, UserSelectMenuBuilder,
    ChannelSelectMenuBuilder, AttachmentBuilder, REST, Routes, SlashCommandBuilder
} = require('discord.js');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

process.on('unhandledRejection', (err) => {
    console.error('Unhandled Rejection:', err);
});

process.on('uncaughtException', (err) => {
    console.error('Unhandled Exception:', err);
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

    // آيديهات رتب الإدارة (عدّلها لو حبيت)
    ROLE_HIGH_STAFF: 'ID_رتبة_High_Staff',
    ROLE_MANAGEMENT: 'ID_رتبة_Management',

    // فاصل التحديث التلقائي بالمللي ثانية (كل دقيقتين = 120000)
    AUTO_SYNC_INTERVAL_MS: 2 * 60 * 1000
};

if (!CONFIG.TOKEN) {
    console.error('Missing DISCORD_TOKEN (or TOKEN) environment variable.');
    process.exit(1);
}

// ================= قاعدة البيانات المحلية =================
const DB_FILE = './database.json';
function loadDB() {
    if (!fs.existsSync(DB_FILE)) {
        fs.writeFileSync(DB_FILE, JSON.stringify({
            groups: {},
            jail: {},
            globalLb: null,
            groupReqLogChannelId: null,
            leaderPanelChannelId: null,
            visits: {}
        }, null, 2));
    }
    const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!data.groups) data.groups = {};
    if (!data.jail) data.jail = {};
    if (!data.globalLb) data.globalLb = null;
    if (!data.leaderPanelChannelId) data.leaderPanelChannelId = null;
    if (!data.visits) data.visits = {};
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
    const activeCount = Object.values(a.activeUsers).filter(
        u => (u.messages || 0) > 0 || (u.voiceJoins || 0) > 0 || (u.voiceMinutes || 0) > 0
    ).length;
    const score =
        (a.totalMessages || 0) * 2 +
        (a.voiceJoins || 0) * 5 +
        (a.voiceMinutes || 0) * 1 +
        activeCount * 10;

    return {
        score,
        totalMessages: a.totalMessages || 0,
        voiceJoins: a.voiceJoins || 0,
        voiceMinutes: a.voiceMinutes || 0,
        activeCount
    };
}

const activeVoiceSessions = new Map(); // guildId:userId -> { groupName, joinedAt, lastTickAt }
const pendingOldGroupDrafts = new Map(); // guildId:adminUserId -> { groupName, chatId, voiceId, lbId, step }
const groupTimeoutTimers = new Map(); // guildId:groupName:userId -> timeoutHandle
const groupVisitTimers = new Map(); // visitKey -> timeoutHandle

// ================= فحص الروابط في شات القروب =================
function hasServerInviteLink(text) {
    if (!text) return false;
    return /(discord\.gg\/|discord\.com\/invite\/|discordapp\.com\/invite\/)/i.test(text);
}

function hasDisallowedExternalLink(text) {
    if (!text) return false;
    if (hasServerInviteLink(text)) return true;

    const urlMatches = text.match(/https?:\/\/[^\s]+/gi) || text.match(/www\.[^\s]+/gi) || [];
    if (urlMatches.length === 0) return false;

    const allowedDomains = [
        'tiktok.com',
        'vm.tiktok.com',
        'vt.tiktok.com',
        'instagram.com',
        'instagr.am',
        'ngl.link',
        'curiouscat.live',
        'tellonym.me',
        'saraha.nu',
        'ask.fm'
    ];

    for (const rawUrl of urlMatches) {
        const normalized = rawUrl.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
        const isAllowed = allowedDomains.some(domain => normalized === domain || normalized.startsWith(`${domain}/`));
        if (!isAllowed) {
            return true;
        }
    }
    return false;
}

// ================= خيارات مدد الزيارة والتايم اوت =================
const VISIT_DURATION_OPTIONS = [
    { label: '1 يوم', value: '1d', ms: 1 * 24 * 60 * 60 * 1000, description: 'زيارة لمدة يوم واحد وينتهي تلقائياً' },
    { label: '3 أيام', value: '3d', ms: 3 * 24 * 60 * 60 * 1000, description: 'زيارة لمدة 3 أيام وينتهي تلقائياً' },
    { label: '7 أيام', value: '7d', ms: 7 * 24 * 60 * 60 * 1000, description: 'زيارة لمدة 7 أيام وينتهي تلقائياً' },
    { label: '14 يوم', value: '14d', ms: 14 * 24 * 60 * 60 * 1000, description: 'زيارة لمدة 14 يوماً وينتهي تلقائياً' },
    { label: '30 يوم', value: '30d', ms: 30 * 24 * 60 * 60 * 1000, description: 'زيارة لمدة 30 يوماً وينتهي تلقائياً' }
];

const TIMEOUT_DURATION_OPTIONS = [
    { label: '5 دقائق', value: '5', minutes: 5, description: 'تايم اوت داخل القروب لمدة 5 دقائق' },
    { label: '15 دقيقة', value: '15', minutes: 15, description: 'تايم اوت داخل القروب لمدة 15 دقيقة' },
    { label: '30 دقيقة', value: '30', minutes: 30, description: 'تايم اوت داخل القروب لمدة 30 دقيقة' },
    { label: '60 دقيقة (ساعة)', value: '60', minutes: 60, description: 'تايم اوت داخل القروب لمدة ساعة' },
    { label: '120 دقيقة (ساعتان)', value: '120', minutes: 120, description: 'تايم اوت داخل القروب لمدة ساعتين' }
];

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
        .setDescription('انشاء قروب جديد متكامل (شات + فويس + ليدربورد)')
        .addStringOption(opt => opt.setName('name').setDescription('اسم القروب').setRequired(true))
        .addUserOption(opt => opt.setName('leader').setDescription('مدير القروب').setRequired(true))
        .addUserOption(opt => opt.setName('deputy').setDescription('نائب مدير القروب').setRequired(false)),

    new SlashCommandBuilder()
        .setName('حذف-قروب')
        .setDescription('حذف قروب بالكامل من السيرفر وقاعدة البيانات')
        .addStringOption(opt => opt.setName('name').setDescription('اسم القروب المراد حذفه').setRequired(true)),

    new SlashCommandBuilder()
        .setName('لوحة-قروب')
        .setDescription('ارسال لوحة القروبات التفاعلية'),

    new SlashCommandBuilder()
        .setName('لوق-قروب')
        .setDescription('تحديد روم اللوق الخاص بطلبات انشاء القروبات'),

    new SlashCommandBuilder()
        .setName('قروب')
        .setDescription('فتح لوحة تحكم الادارة للقروبات'),

    new SlashCommandBuilder()
        .setName('تحكم-قروبات')
        .setDescription('فتح لوحة تحكم مدير القروب'),

    new SlashCommandBuilder()
        .setName('تسجيل-قروب-قديم')
        .setDescription('ربط قروب موجود مسبقا بنظام البوت')
        .addStringOption(opt => opt.setName('name').setDescription('اسم القروب').setRequired(true))
        .addUserOption(opt => opt.setName('leader').setDescription('مدير القروب').setRequired(true))
        .addChannelOption(opt => opt.setName('chat').setDescription('روم الشات الحالي').setRequired(true))
        .addChannelOption(opt => opt.setName('voice').setDescription('روم الفويس الحالي').setRequired(true))
        .addChannelOption(opt => opt.setName('leaderboard').setDescription('روم الليدربورد الحالي').setRequired(true)),

    new SlashCommandBuilder()
        .setName('ليد-بورد')
        .setDescription('عرض ترتيب القروبات الاكثر تفاعلا وتجميعا للنقاط'),

    new SlashCommandBuilder()
        .setName('تغيير-اسم-القروب')
        .setDescription('[للمدير] تغيير اسم القروب والرومات الخاصة به')
        .addStringOption(opt => opt.setName('new_name').setDescription('الاسم الجديد للقروب').setRequired(true)),

    new SlashCommandBuilder()
        .setName('اضافة-عضو-للقروب')
        .setDescription('[للمدير] اضافة عضو جديد ليتمكن من رؤية رومات القروب')
        .addUserOption(opt => opt.setName('member').setDescription('العضو المراد اضافته').setRequired(true)),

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
        .setDescription('[للمدير] اعطاء تايم اوت للعضو داخل رومات القروب فقط')
        .addUserOption(opt => opt.setName('member').setDescription('العضو').setRequired(true))
        .addIntegerOption(opt => opt.setName('minutes').setDescription('المدة بالدقائق').setRequired(true)),

    new SlashCommandBuilder()
        .setName('صلاحية-لعضو')
        .setDescription('[للمدير] اعطاء صلاحية اضافية لعضو في القروب')
        .addUserOption(opt => opt.setName('member').setDescription('العضو').setRequired(true)),

    new SlashCommandBuilder()
        .setName('قفل-الدردشة')
        .setDescription('[للمدير] قفل الكتابة في شات القروب عن الاعضاء'),

    new SlashCommandBuilder()
        .setName('فتح-الدردشة')
        .setDescription('[للمدير] فتح الكتابة في شات القروب للاعضاء'),

    new SlashCommandBuilder()
        .setName('تحديد-نائب-قروب')
        .setDescription('[للمدير] تعيين او تغيير نائب مدير القروب')
        .addUserOption(opt => opt.setName('deputy').setDescription('النائب الجديد').setRequired(true)),

    new SlashCommandBuilder()
        .setName('سحب-نائب-قروب')
        .setDescription('[للمدير] سحب صفة النائب من عضو القروب')
        .addUserOption(opt => opt.setName('deputy').setDescription('العضو المراد سحب النيابة منه').setRequired(false))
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
        if (role === 'any' && (gData.leaderId === userId || gData.deputyId === userId || (gData.members && gData.members.includes(userId)))) {
            return { name: gName, data: gData };
        }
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
    const clean = arg.trim();
    const mentionMatch = clean.match(/^<@!?(\d+)>$/);
    let userId = mentionMatch ? mentionMatch[1] : clean.replace(/\D/g, '');

    if (userId) {
        const cached = guild.members.cache.get(userId);
        if (cached) return cached.user;
        const fetched = await guild.members.fetch(userId).catch(() => null);
        if (fetched) return fetched.user;
    }

    const lowered = clean.replace(/^@/, '').toLowerCase();
    if (!lowered) return null;

    if (guild.members.cache.size < guild.memberCount) {
        await guild.members.fetch().catch(() => {});
    }

    const matchedMember = guild.members.cache.find(m =>
        m.user.username.toLowerCase() === lowered ||
        (m.user.globalName && m.user.globalName.toLowerCase() === lowered) ||
        (m.displayName && m.displayName.toLowerCase() === lowered)
    );
    return matchedMember ? matchedMember.user : null;
}

function resolveChannel(guild, arg) {
    if (!arg) return null;
    const clean = arg.trim();
    const mentionMatch = clean.match(/^<#(\d+)>$/);
    const chId = mentionMatch ? mentionMatch[1] : clean.replace(/\D/g, '');
    if (chId) {
        const byId = guild.channels.cache.get(chId);
        if (byId) return byId;
    }
    const lowered = clean.replace(/^#/, '').toLowerCase();
    return guild.channels.cache.find(c => c.name.toLowerCase() === lowered) || null;
}

// ================= إضافة المدير والنائب تلقائياً في روم التحكم (permission / لوحة المدير) =================
async function syncPermissionChannelForGroup(guild, groupData, panelChannelId = null) {
    const db = loadDB();
    const targetChId = panelChannelId || groupData.permissionChannelId || db.leaderPanelChannelId;
    if (!targetChId) return;

    const permCh = guild.channels.cache.get(targetChId);
    if (!permCh || !permCh.permissionOverwrites) return;

    groupData.permissionChannelId = targetChId;

    await permCh.permissionOverwrites.edit(guild.id, {
        ViewChannel: false
    }).catch(() => {});

    for (const roleId of getAdminRoleIds(guild)) {
        await permCh.permissionOverwrites.edit(roleId, {
            ViewChannel: true,
            SendMessages: true,
            ReadMessageHistory: true
        }).catch(() => {});
    }

    const staffIds = new Set([groupData.leaderId]);
    if (groupData.deputyId) staffIds.add(groupData.deputyId);

    for (const userId of staffIds) {
        await permCh.permissionOverwrites.edit(userId, {
            ViewChannel: true,
            SendMessages: true,
            ReadMessageHistory: true
        }).catch(() => {});
    }
}

async function syncPermissionChannelForAllGroups(guild, db, panelChannelId) {
    if (panelChannelId) {
        db.leaderPanelChannelId = panelChannelId;
        saveDB(db);
    }
    for (const groupData of Object.values(db.groups)) {
        await syncPermissionChannelForGroup(guild, groupData, panelChannelId);
    }
}

// ================= رسالة الترحيب بإيمبد وبروفايل العضو داخل شات القروب =================
async function sendGroupWelcomeEmbed(guild, groupName, groupData, userId) {
    if (!groupData || !groupData.chatId) return;
    const chatCh = guild.channels.cache.get(groupData.chatId);
    if (!chatCh || chatCh.type !== ChannelType.GuildText) return;

    const memberObj = await guild.members.fetch(userId).catch(() => null);
    const userObj = memberObj ? memberObj.user : await client.users.fetch(userId).catch(() => null);
    const displayName = memberObj ? memberObj.displayName : (userObj ? userObj.username : userId);
    const avatarUrl = userObj ? userObj.displayAvatarURL({ extension: 'png', size: 512 }) : null;

    const welcomeEmbed = new EmbedBuilder()
        .setColor('#18181b')
        .setTitle(`مرحبا بك في ${groupName}`)
        .setDescription(`أهلاً وسهلاً بك يا <@${userId}> (**${displayName}**) في قروب **${groupName}**!`)
        .addFields(
            { name: 'العضو', value: `<@${userId}>`, inline: true },
            { name: 'مدير القروب', value: `<@${groupData.leaderId}>`, inline: true }
        )
        .setTimestamp();

    if (avatarUrl) {
        welcomeEmbed.setThumbnail(avatarUrl);
    }

    await chatCh.send({ content: `<@${userId}>`, embeds: [welcomeEmbed] }).catch(() => {});
}

// ================= تطبيق صلاحيات القروب =================
// - الشات: مخفي عن الجميع ويظهر فقط للأعضاء المضافين والزوار المقبولين مع السماح بالرسائل والصور والفويس ريكورد
// - الفويس: يظهر للعامة ولكن لا يدخله إلا المتضافون في القروب (كل الصلاحيات ما عدا MuteMembers / DeafenMembers / MoveMembers)
// - الليدربورد: مخفي عن الجميع ويظهر لأعضاء القروب والمدير فقط بدون صلاحية إرسال رسائل
async function enforcePrivateGroupChannels(guild, groupData) {
    const adminRoleIds = getAdminRoleIds(guild);
    const allowedUsers = new Set([groupData.leaderId]);
    if (groupData.deputyId) allowedUsers.add(groupData.deputyId);
    for (const mId of (groupData.members || [])) allowedUsers.add(mId);

    const chatCh = guild.channels.cache.get(groupData.chatId);
    if (chatCh && chatCh.permissionOverwrites) {
        await chatCh.permissionOverwrites.edit(guild.id, { ViewChannel: false }).catch(() => {});
        for (const roleId of adminRoleIds) {
            await chatCh.permissionOverwrites.edit(roleId, {
                ViewChannel: true,
                ManageChannels: true
            }).catch(() => {});
        }
        for (const [owId, ow] of chatCh.permissionOverwrites.cache) {
            if (ow.type === 1 && !allowedUsers.has(owId)) {
                await chatCh.permissionOverwrites.delete(owId).catch(() => {});
            }
        }
    }

    const voiceCh = guild.channels.cache.get(groupData.voiceId);
    if (voiceCh && voiceCh.permissionOverwrites) {
        await voiceCh.permissionOverwrites.edit(guild.id, {
            ViewChannel: true,
            Connect: false,
            Speak: false,
            MuteMembers: false,
            DeafenMembers: false,
            MoveMembers: false
        }).catch(() => {});
        for (const roleId of adminRoleIds) {
            await voiceCh.permissionOverwrites.edit(roleId, {
                ViewChannel: true,
                Connect: true,
                Speak: true,
                ManageChannels: true
            }).catch(() => {});
        }
        for (const [owId, ow] of voiceCh.permissionOverwrites.cache) {
            if (ow.type === 1 && !allowedUsers.has(owId)) {
                await voiceCh.permissionOverwrites.delete(owId).catch(() => {});
            }
        }
    }

    const lbCh = guild.channels.cache.get(groupData.lbId);
    if (lbCh && lbCh.permissionOverwrites) {
        await lbCh.permissionOverwrites.edit(guild.id, {
            ViewChannel: false,
            SendMessages: false
        }).catch(() => {});
        for (const roleId of adminRoleIds) {
            await lbCh.permissionOverwrites.edit(roleId, {
                ViewChannel: true,
                ManageChannels: true
            }).catch(() => {});
        }
        for (const [owId, ow] of lbCh.permissionOverwrites.cache) {
            if (ow.type === 1 && !allowedUsers.has(owId)) {
                await lbCh.permissionOverwrites.delete(owId).catch(() => {});
            }
        }
    }
}

async function applyMemberGroupPermissions(guild, groupData, userId) {
    const chatPerms = {
        ViewChannel: true,
        SendMessages: true,
        AttachFiles: true,
        EmbedLinks: true,
        ReadMessageHistory: true,
        UseExternalEmojis: true,
        UseExternalStickers: true,
        AddReactions: true
    };
    if (PermissionsBitField.Flags.SendVoiceMessages) {
        chatPerms.SendVoiceMessages = true;
    }

    const voicePerms = {
        ViewChannel: true,
        Connect: true,
        Speak: true,
        Stream: true,
        UseVAD: true,
        MuteMembers: false,
        DeafenMembers: false,
        MoveMembers: false
    };

    const lbPerms = {
        ViewChannel: true,
        ReadMessageHistory: true,
        SendMessages: false,
        AttachFiles: false,
        AddReactions: false
    };

    const chatCh = guild.channels.cache.get(groupData.chatId);
    const voiceCh = guild.channels.cache.get(groupData.voiceId);
    const lbCh = guild.channels.cache.get(groupData.lbId);

    if (chatCh) {
        await chatCh.permissionOverwrites.edit(userId, chatPerms).catch(() => {});
    }
    if (voiceCh) {
        await voiceCh.permissionOverwrites.edit(userId, voicePerms).catch(() => {});
    }
    if (lbCh) {
        await lbCh.permissionOverwrites.edit(userId, lbPerms).catch(() => {});
    }
}

async function removeMemberGroupPermissions(guild, groupData, userId) {
    for (const chId of [groupData.chatId, groupData.voiceId, groupData.lbId]) {
        const ch = guild.channels.cache.get(chId);
        if (ch) await ch.permissionOverwrites.delete(userId).catch(() => {});
    }
    const memberObj = await guild.members.fetch(userId).catch(() => null);
    if (memberObj && memberObj.voice && memberObj.voice.channelId === groupData.voiceId) {
        await memberObj.voice.disconnect().catch(() => {});
    }
}

async function applyVoiceModeratorPermissions(guild, groupData, userId) {
    const voiceCh = guild.channels.cache.get(groupData.voiceId);
    if (voiceCh) {
        await voiceCh.permissionOverwrites.edit(userId, {
            ViewChannel: true,
            Connect: true,
            Speak: true,
            Stream: true,
            UseVAD: true,
            MuteMembers: true,
            DeafenMembers: true,
            MoveMembers: true
        }).catch(() => {});
    }
    const chatCh = guild.channels.cache.get(groupData.chatId);
    if (chatCh) {
        await chatCh.permissionOverwrites.edit(userId, {
            ViewChannel: true,
            SendMessages: true,
            AttachFiles: true,
            ...(PermissionsBitField.Flags.SendVoiceMessages ? { SendVoiceMessages: true } : {})
        }).catch(() => {});
    }
    const lbCh = guild.channels.cache.get(groupData.lbId);
    if (lbCh) {
        await lbCh.permissionOverwrites.edit(userId, {
            ViewChannel: true,
            SendMessages: false
        }).catch(() => {});
    }
}

async function applyGroupTimeout(guild, groupName, groupData, targetUserId, minutes) {
    const chatCh = guild.channels.cache.get(groupData.chatId);
    const voiceCh = guild.channels.cache.get(groupData.voiceId);

    if (chatCh) {
        await chatCh.permissionOverwrites.edit(targetUserId, {
            SendMessages: false,
            AttachFiles: false,
            ...(PermissionsBitField.Flags.SendVoiceMessages ? { SendVoiceMessages: false } : {})
        }).catch(() => {});
    }
    if (voiceCh) {
        await voiceCh.permissionOverwrites.edit(targetUserId, {
            Connect: false,
            Speak: false
        }).catch(() => {});
        const memberObj = await guild.members.fetch(targetUserId).catch(() => null);
        if (memberObj && memberObj.voice && memberObj.voice.channelId === voiceCh.id) {
            await memberObj.voice.disconnect().catch(() => {});
        }
    }

    const timerKey = `${guild.id}:${groupName}:${targetUserId}`;
    if (groupTimeoutTimers.has(timerKey)) {
        clearTimeout(groupTimeoutTimers.get(timerKey));
    }

    const handle = setTimeout(async () => {
        groupTimeoutTimers.delete(timerKey);
        const latestDb = loadDB();
        const latestGroup = latestDb.groups[groupName];
        if (latestGroup) {
            await clearGroupTimeout(guild, groupName, latestGroup, targetUserId);
        }
    }, minutes * 60 * 1000);

    groupTimeoutTimers.set(timerKey, handle);
}

async function clearGroupTimeout(guild, groupName, groupData, targetUserId) {
    const timerKey = `${guild.id}:${groupName}:${targetUserId}`;
    if (groupTimeoutTimers.has(timerKey)) {
        clearTimeout(groupTimeoutTimers.get(timerKey));
        groupTimeoutTimers.delete(timerKey);
    }

    if (groupData.members && groupData.members.includes(targetUserId)) {
        await applyMemberGroupPermissions(guild, groupData, targetUserId);
    } else {
        const chatCh = guild.channels.cache.get(groupData.chatId);
        const voiceCh = guild.channels.cache.get(groupData.voiceId);
        if (chatCh) await chatCh.permissionOverwrites.delete(targetUserId).catch(() => {});
        if (voiceCh) await voiceCh.permissionOverwrites.delete(targetUserId).catch(() => {});
    }
}

// ================= نظام زيارات القروب والطرد التلقائي عند انتهاء المدة =================
async function expireGroupVisit(guild, visitKey, notifyChat = true) {
    if (groupVisitTimers.has(visitKey)) {
        clearTimeout(groupVisitTimers.get(visitKey));
        groupVisitTimers.delete(visitKey);
    }

    const db = loadDB();
    const visit = db.visits[visitKey];
    if (!visit) return;

    delete db.visits[visitKey];
    const groupData = db.groups[visit.groupName];
    if (groupData) {
        const isPermanentMember = (groupData.members || []).includes(visit.visitorId);
        if (!isPermanentMember) {
            await removeMemberGroupPermissions(guild, groupData, visit.visitorId);
        }
        if (notifyChat && groupData.chatId) {
            const chatCh = guild.channels.cache.get(groupData.chatId);
            if (chatCh) {
                await chatCh.send(
                    `انتهت مدة زيارة <@${visit.visitorId}> (${visit.durationLabel}) لقروب **${visit.groupName}** وتم إخراجه تلقائياً من القروب.`
                ).catch(() => {});
            }
        }
    }
    saveDB(db);
}

function scheduleGroupVisitExpiration(guild, visitKey, endsAt) {
    if (groupVisitTimers.has(visitKey)) {
        clearTimeout(groupVisitTimers.get(visitKey));
    }
    const remainingMs = Math.max(0, endsAt - Date.now());
    const handle = setTimeout(async () => {
        await expireGroupVisit(guild, visitKey, true);
    }, remainingMs);
    groupVisitTimers.set(visitKey, handle);
}

async function restoreAndCheckVisits(guild) {
    const db = loadDB();
    const now = Date.now();
    for (const [visitKey, visit] of Object.entries(db.visits)) {
        if (visit.guildId && visit.guildId !== guild.id) continue;
        if (visit.endsAt <= now) {
            await expireGroupVisit(guild, visitKey, true);
        } else {
            scheduleGroupVisitExpiration(guild, visitKey, visit.endsAt);
        }
    }
}

// ================= اللوحات (صورة وتحتها الأزرار فقط بدون إيمبد أو نصوص) =================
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

function buildImageOnlyPanelMessage(components) {
    const img = resolvePanelImage();
    if (img) {
        const attachment = new AttachmentBuilder(img.fullPath, { name: img.fileName });
        return { files: [attachment], components };
    }
    return { components };
}

function buildPublicGroupPanelPayload() {
    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('btn_join_request')
            .setLabel('طلب انضمام')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('btn_visit_group')
            .setLabel('زيارة قروب')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('btn_list_groups')
            .setLabel('القروبات')
            .setStyle(ButtonStyle.Secondary)
    );
    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('btn_create_group_ticket')
            .setLabel('انشاء قروب')
            .setStyle(ButtonStyle.Secondary)
    );
    return buildImageOnlyPanelMessage([row1, row2]);
}

function buildAdminGroupPanelPayload() {
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('admin_btn_create_group')
            .setLabel('انشاء قروب')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('admin_btn_delete_group')
            .setLabel('حذف قروب')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('admin_btn_register_old')
            .setLabel('تسجيل قديم')
            .setStyle(ButtonStyle.Secondary)
    );
    return buildImageOnlyPanelMessage([row]);
}

// أزرار لوحة تحكم مدير القروب: 3 + 3 + 3 متساوية وتحتها زر شرح
function buildLeaderGroupPanelPayload() {
    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('mgr_btn_add_member')
            .setLabel('اضافة عضو')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mgr_btn_kick_member')
            .setLabel('طرد عضو')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mgr_btn_set_deputy')
            .setLabel('تحديد نائب')
            .setStyle(ButtonStyle.Secondary)
    );

    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('mgr_btn_remove_deputy')
            .setLabel('سحب النائب')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mgr_btn_rename')
            .setLabel('تغيير الاسم')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mgr_btn_lock_chat')
            .setLabel('قفل الدردشة')
            .setStyle(ButtonStyle.Secondary)
    );

    const row3 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('mgr_btn_unlock_chat')
            .setLabel('فتح الدردشة')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mgr_btn_perm_member')
            .setLabel('صلاحية لعضو')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mgr_btn_timeout_member')
            .setLabel('تايم اوت')
            .setStyle(ButtonStyle.Secondary)
    );

    const row4 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('mgr_btn_guide')
            .setLabel('شرح')
            .setStyle(ButtonStyle.Secondary)
    );

    return buildImageOnlyPanelMessage([row1, row2, row3, row4]);
}

function buildLeaderButtonsGuideEmbed() {
    return new EmbedBuilder()
        .setColor('#141414')
        .setTitle('شرح أزرار لوحة تحكم مدير القروب')
        .setDescription(
            '1. اضافة عضو: يفتح قائمة أعضاء السيرفر لإضافة العضو ومنحه صلاحية الشات (رسائل وصور وفويس ريكورد) والفويس ورؤية الليدربورد.\n' +
            '2. طرد عضو: يفتح قائمة أعضاء السيرفر لطرد العضو وسحب صلاحياته وفصله من الفويس.\n' +
            '3. تحديد نائب: يفتح قائمة أعضاء السيرفر لتعيين نائب مدير القروب ومنحه صلاحيات الفويس الكاملة وإضافته للوحة التحكم.\n' +
            '4. سحب النائب: يفتح قائمة أعضاء السيرفر لسحب صفة النائب وصلاحياته الإضافية من العضو.\n' +
            '5. تغيير الاسم: يفتح نافذة لتغيير اسم القروب وتحديث أسماء الرومات الخاصة به.\n' +
            '6. قفل الدردشة: يقفل الكتابة في شات القروب عن الأعضاء.\n' +
            '7. فتح الدردشة: يفتح الكتابة في شات القروب للأعضاء.\n' +
            '8. صلاحية لعضو: يفتح قائمة أعضاء السيرفر لمنح العضو صلاحية إضافية في شات القروب.\n' +
            '9. تايم اوت: يفتح قائمة أعضاء القروب لتحديد مدة التايم اوت داخل القروب فقط أو فكه.'
        );
}

// ================= تقارير الليدربورد والتحديث التلقائي كل دقيقتين =================
function flushActiveVoiceSessionsForGuild(guild, db) {
    const now = Date.now();
    let changed = false;

    for (const [key, session] of activeVoiceSessions.entries()) {
        if (!key.startsWith(`${guild.id}:`)) continue;
        const userId = key.split(':')[1];
        const group = db.groups[session.groupName];
        if (!group) {
            activeVoiceSessions.delete(key);
            continue;
        }
        const elapsedMinutes = Math.floor((now - session.lastTickAt) / 60000);
        if (elapsedMinutes > 0) {
            const analytics = ensureGroupAnalytics(group);
            analytics.voiceMinutes = (analytics.voiceMinutes || 0) + elapsedMinutes;
            const uStat = getUserStat(analytics, userId);
            uStat.voiceMinutes = (uStat.voiceMinutes || 0) + elapsedMinutes;
            session.lastTickAt = session.lastTickAt + elapsedMinutes * 60000;
            changed = true;
        }
    }

    if (changed) {
        saveDB(db);
    }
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
            `**${idx + 1}.** <@${m.userId}> — **${m.points}** نقطة\n` +
            `الرسائل: \`${m.messages}\` | دخول الفويس: \`${m.voiceJoins}\` | دقائق الفويس: \`${m.voiceMinutes}د\``
        ).join('\n\n')
        : 'لا يوجد تفاعل مسجل بعد في هذا القروب.';

    return new EmbedBuilder()
        .setColor('#18181b')
        .setTitle(`ليدربورد قروب ${groupName}`)
        .setDescription(
            `**المدير:** <@${groupData.leaderId}>${groupData.deputyId ? `  |  **النائب:** <@${groupData.deputyId}>` : ''}\n` +
            `**إجمالي النقاط:** \`${stats.score}\` نقطة`
        )
        .addFields(
            { name: 'إجمالي الرسائل', value: `\`${stats.totalMessages}\``, inline: true },
            { name: 'دخول الفويس', value: `\`${stats.voiceJoins}\` مرة (\`${stats.voiceMinutes}د\`)`, inline: true },
            { name: 'الأعضاء المتفاعلون', value: `\`${stats.activeCount}\` عضو`, inline: true },
            { name: 'أبرز المتفاعلين', value: topText, inline: false }
        )
        .setFooter({ text: 'يتم التحديث تلقائياً كل دقيقتين' })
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
        console.error('Failed syncing group leaderboard channel:', err);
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
            .setColor('#18181b')
            .setTitle('ليدربورد القروبات العام')
            .setDescription('لا توجد قروبات مسجلة حالياً.');
    }

    entries.sort((a, b) => b.stats.score - a.stats.score);

    const lines = entries.slice(0, 10).map((item, index) => (
        `**${index + 1}. ${item.name}** — **${item.stats.score}** نقطة\n` +
        `المدير: <@${item.data.leaderId}> | الأعضاء: \`${item.data.members ? item.data.members.length : 1}\`\n` +
        `الرسائل: \`${item.stats.totalMessages}\` | الفويس: \`${item.stats.voiceJoins}\` دخول (\`${item.stats.voiceMinutes}د\`) | المتفاعلون: \`${item.stats.activeCount}\``
    ));

    return new EmbedBuilder()
        .setColor('#18181b')
        .setTitle(`ترتيب القروبات الأكثر تفاعلاً — ${guild.name}`)
        .setDescription(lines.join('\n\n'))
        .setFooter({ text: 'يتم التحديث تلقائياً كل دقيقتين' })
        .setTimestamp();
}

async function syncAllLeaderboards(guild) {
    const db = loadDB();
    flushActiveVoiceSessionsForGuild(guild, db);

    for (const groupName of Object.keys(db.groups)) {
        await syncGroupLeaderboardChannel(guild, db, groupName);
    }

    if (db.globalLb && db.globalLb.channelId && db.globalLb.messageId) {
        const ch = guild.channels.cache.get(db.globalLb.channelId);
        if (ch && ch.type === ChannelType.GuildText) {
            const msg = await ch.messages.fetch(db.globalLb.messageId).catch(() => null);
            if (msg) {
                await msg.edit({ embeds: [buildTopGroupsLeaderboardEmbed(guild, db)] }).catch(() => {});
            }
        }
    }
}

async function collectExistingGroupMembers(guild, chatId, voiceId, lbId, leaderId) {
    const memberIds = new Set([leaderId]);
    for (const chId of [chatId, voiceId, lbId]) {
        const ch = guild.channels.cache.get(chId);
        if (!ch || !ch.permissionOverwrites) continue;
        for (const [id, ow] of ch.permissionOverwrites.cache) {
            if (ow.type === 1 && ow.allow && ow.allow.has(PermissionsBitField.Flags.ViewChannel)) {
                memberIds.add(id);
            }
        }
    }
    return [...memberIds];
}

async function registerOldGroupFinal(guild, db, adminId, leaderId, draft, panelChannelId = null) {
    const cleanName = draft.groupName.trim();
    const existingMembers = await collectExistingGroupMembers(guild, draft.chatId, draft.voiceId, draft.lbId, leaderId);
    const members = [...new Set([leaderId, ...existingMembers])];

    const groupObj = {
        leaderId,
        deputyId: null,
        members,
        chatId: draft.chatId,
        voiceId: draft.voiceId,
        lbId: draft.lbId,
        permissionChannelId: panelChannelId || db.leaderPanelChannelId || null,
        stats: {},
        analytics: {
            totalMessages: 0,
            voiceJoins: 0,
            voiceMinutes: 0,
            activeUsers: {},
            lbMessageId: null
        }
    };

    db.groups[cleanName] = groupObj;
    saveDB(db);
    pendingOldGroupDrafts.delete(`${guild.id}:${adminId}`);

    await enforcePrivateGroupChannels(guild, groupObj);
    await applyVoiceModeratorPermissions(guild, groupObj, leaderId);
    for (const mId of members) {
        if (mId !== leaderId) {
            await applyMemberGroupPermissions(guild, groupObj, mId);
        }
    }
    await syncPermissionChannelForGroup(guild, groupObj, groupObj.permissionChannelId);

    await syncGroupLeaderboardChannel(guild, db, cleanName);
}

// ================= تنفيذ إنشاء القروب =================
async function handleCreateGroup(guild, db, groupName, leader, deputy, panelChannelId = null) {
    const cleanName = groupName.trim();
    if (!cleanName) return { ok: false, message: 'يرجى إدخال اسم صحيح للقروب.' };
    if (db.groups[cleanName]) {
        return { ok: false, message: 'يوجد قروب بهذا الاسم بالفعل.' };
    }

    const catVoice = guild.channels.cache.find(c => c.name.toLowerCase().includes(CONFIG.CAT_VOICE_NAME.toLowerCase()) && c.type === ChannelType.GuildCategory);
    const catChat = guild.channels.cache.find(c => c.name.toLowerCase() === CONFIG.CAT_CHAT_NAME.toLowerCase() && c.type === ChannelType.GuildCategory);
    const catLb = guild.channels.cache.find(c => c.name.toLowerCase().includes('leader') && c.name.toLowerCase().includes('group') && c.type === ChannelType.GuildCategory);

    const adminRoleIds = getAdminRoleIds(guild);
    const staffOverwrites = [
        ...adminRoleIds.map(roleId => ({
            id: roleId,
            allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ManageChannels]
        })),
        {
            id: leader.id,
            allow: [
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
                PermissionsBitField.Flags.AttachFiles,
                PermissionsBitField.Flags.Connect,
                PermissionsBitField.Flags.Speak,
                PermissionsBitField.Flags.MuteMembers,
                PermissionsBitField.Flags.DeafenMembers,
                PermissionsBitField.Flags.MoveMembers
            ]
        }
    ];

    if (deputy && deputy.id !== leader.id) {
        staffOverwrites.push({
            id: deputy.id,
            allow: [
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
                PermissionsBitField.Flags.AttachFiles,
                PermissionsBitField.Flags.Connect,
                PermissionsBitField.Flags.Speak,
                PermissionsBitField.Flags.MuteMembers,
                PermissionsBitField.Flags.DeafenMembers,
                PermissionsBitField.Flags.MoveMembers
            ]
        });
    }

    // الشات مخفي عن الجميع ويظهر فقط للأعضاء المضافين
    const chatChannel = await guild.channels.create({
        name: `${cleanName}・chat`,
        type: ChannelType.GuildText,
        parent: catChat ? catChat.id : null,
        permissionOverwrites: [
            { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
            ...staffOverwrites
        ]
    });

    // الفويس يظهر للعامة ولكن لا يدخله إلا المتضافون في القروب
    const voiceChannel = await guild.channels.create({
        name: cleanName,
        type: ChannelType.GuildVoice,
        parent: catVoice ? catVoice.id : null,
        permissionOverwrites: [
            {
                id: guild.id,
                allow: [PermissionsBitField.Flags.ViewChannel],
                deny: [
                    PermissionsBitField.Flags.Connect,
                    PermissionsBitField.Flags.Speak,
                    PermissionsBitField.Flags.MuteMembers,
                    PermissionsBitField.Flags.DeafenMembers,
                    PermissionsBitField.Flags.MoveMembers
                ]
            },
            ...staffOverwrites
        ]
    });

    // الليدربورد مخفي عن الجميع ويظهر لأعضاء القروب والمدير فقط بدون إرسال رسائل
    const lbChannel = await guild.channels.create({
        name: `leaderbored ${cleanName}`,
        type: ChannelType.GuildText,
        parent: catLb ? catLb.id : null,
        permissionOverwrites: [
            {
                id: guild.id,
                deny: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages]
            },
            ...staffOverwrites.map(ow => ({
                ...ow,
                allow: ow.allow.filter(p => p !== PermissionsBitField.Flags.SendMessages)
            }))
        ]
    });

    const membersList = [leader.id];
    if (deputy && deputy.id !== leader.id) membersList.push(deputy.id);

    const groupObj = {
        leaderId: leader.id,
        deputyId: deputy && deputy.id !== leader.id ? deputy.id : null,
        members: membersList,
        chatId: chatChannel.id,
        voiceId: voiceChannel.id,
        lbId: lbChannel.id,
        permissionChannelId: panelChannelId || db.leaderPanelChannelId || null,
        stats: {},
        analytics: {
            totalMessages: 0,
            voiceJoins: 0,
            voiceMinutes: 0,
            activeUsers: {},
            lbMessageId: null
        }
    };

    db.groups[cleanName] = groupObj;
    saveDB(db);

    await syncPermissionChannelForGroup(guild, groupObj, groupObj.permissionChannelId);
    await syncGroupLeaderboardChannel(guild, db, cleanName);

    return { ok: true, message: `تم إنشاء قروب ${cleanName} بنجاح وتعيين <@${leader.id}> مديراً له.` };
}

// ================= تسجيل أوامر السلاش وتشغيل المؤقت التلقائي كل دقيقتين =================
client.once('clientReady', async () => {
    console.log(`Logged in as ${client.user.tag}`);
    const rest = new REST({ version: '10' }).setToken(CONFIG.TOKEN);
    try {
        const guild = client.guilds.cache.first();
        if (guild) {
            await rest.put(
                Routes.applicationGuildCommands(client.user.id, guild.id),
                { body: slashCommands }
            );
            console.log(`Slash commands registered instantly for: ${guild.name}`);
        } else {
            await rest.put(
                Routes.applicationCommands(client.user.id),
                { body: slashCommands }
            );
            console.log('Slash commands registered globally.');
        }
    } catch (error) {
        console.error('Error registering slash commands:', error);
    }

    for (const [, guild] of client.guilds.cache) {
        await restoreAndCheckVisits(guild).catch(() => {});
        await syncAllLeaderboards(guild).catch(() => {});
    }

    setInterval(async () => {
        for (const [, guild] of client.guilds.cache) {
            await restoreAndCheckVisits(guild).catch(() => {});
            await syncAllLeaderboards(guild).catch(() => {});
        }
    }, CONFIG.AUTO_SYNC_INTERVAL_MS);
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

    if (oldGroup && oldState.channelId !== newState.channelId) {
        const sessionKey = `${guild.id}:${member.id}`;
        const session = activeVoiceSessions.get(sessionKey);
        if (session && session.groupName === oldGroup.name) {
            const elapsedMinutes = Math.max(1, Math.round((Date.now() - session.lastTickAt) / 60000));
            const analytics = ensureGroupAnalytics(oldGroup.data);
            analytics.voiceMinutes = (analytics.voiceMinutes || 0) + elapsedMinutes;
            const uStat = getUserStat(analytics, member.id);
            uStat.voiceMinutes = (uStat.voiceMinutes || 0) + elapsedMinutes;
            activeVoiceSessions.delete(sessionKey);
            saveDB(db);
        }
    }

    if (newGroup && oldState.channelId !== newState.channelId) {
        const analytics = ensureGroupAnalytics(newGroup.data);
        analytics.voiceJoins = (analytics.voiceJoins || 0) + 1;
        const uStat = getUserStat(analytics, member.id);
        uStat.voiceJoins = (uStat.voiceJoins || 0) + 1;

        const now = Date.now();
        activeVoiceSessions.set(`${guild.id}:${member.id}`, {
            groupName: newGroup.name,
            joinedAt: now,
            lastTickAt: now
        });

        saveDB(db);
    }
});

// ================= استقبال أوامر الرسائل (! و +) والمنشنات وتتبع الرسائل والروابط =================
client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;

    const db = loadDB();
    const guild = message.guild;

    // إذا كان الأدمن في خطوة انتظار منشن مدير القروب القديم
    const pendingKey = `${guild.id}:${message.author.id}`;
    const pendingDraft = pendingOldGroupDrafts.get(pendingKey);
    if (pendingDraft && pendingDraft.step === 'await_leader_mention' && isAdmin(message.member)) {
        const mentionedUser = message.mentions.users.first() || await resolveUser(guild, message.content);
        if (mentionedUser) {
            await registerOldGroupFinal(guild, db, message.author.id, mentionedUser.id, pendingDraft, message.channel.id);
            return message.reply(
                `تم اعتماد <@${mentionedUser.id}> مديراً لقروب **${pendingDraft.groupName}** وربط الرومات بنجاح:\n` +
                `الشات: <#${pendingDraft.chatId}> | الفويس: <#${pendingDraft.voiceId}> | الليدربورد: <#${pendingDraft.lbId}>`
            );
        }
    }

    const chatGroup = findGroupByChatId(db, message.channel.id);
    if (chatGroup) {
        const isStaff = message.author.id === chatGroup.data.leaderId ||
                        message.author.id === chatGroup.data.deputyId ||
                        isAdmin(message.member);

        if (!isStaff && hasDisallowedExternalLink(message.content)) {
            await message.delete().catch(() => {});
            const warnMsg = await message.channel.send({
                content: `<@${message.author.id}> ممنوع إرسال روابط السيرفرات أو الروابط غير المسموحة في شات القروب (المسموح: تيك توك، إنستغرام، وروابط الأسئلة).`
            });
            setTimeout(() => warnMsg.delete().catch(() => {}), 5000);
            return;
        }

        const analytics = ensureGroupAnalytics(chatGroup.data);
        analytics.totalMessages = (analytics.totalMessages || 0) + 1;
        const uStat = getUserStat(analytics, message.author.id);
        uStat.messages = (uStat.messages || 0) + 1;
        saveDB(db);
    }

    const content = message.content.trim();
    const lowerContent = content.toLowerCase();

    // ---------------- 1. أوامر الأدمنستريتر بالبادئة (!) ----------------
    if (content.startsWith(CONFIG.ADMIN_PREFIX)) {
        const withoutPrefix = content.slice(CONFIG.ADMIN_PREFIX.length).trim();
        const [cmdRaw, ...args] = withoutPrefix.split(/\s+/);
        const cmd = (cmdRaw || '').toLowerCase();

        if (cmd === 'ليد-بورد' || cmd === 'ليد_بورد' || cmd === 'ليدبورد') {
            flushActiveVoiceSessionsForGuild(guild, db);
            const embed = buildTopGroupsLeaderboardEmbed(guild, db);
            const sent = await message.reply({ embeds: [embed] });
            db.globalLb = { channelId: sent.channel.id, messageId: sent.id };
            saveDB(db);
            return;
        }

        if (lowerContent === '!تحكم قروبات' || lowerContent === '!تحكم-قروبات' || lowerContent === '!تحكم_قروبات') {
            const userGroup = getUserGroup(db, message.author.id, 'staff');
            if (!userGroup && !isAdmin(message.member)) {
                return message.reply('هذه اللوحة مخصصة لمدراء القروبات ونوابهم فقط.');
            }
            await syncPermissionChannelForAllGroups(guild, db, message.channel.id);
            const payload = buildLeaderGroupPanelPayload();
            return message.channel.send(payload);
        }

        if (cmd === 'قروب') {
            if (!isAdmin(message.member)) {
                return message.reply('هذا الأمر مخصص لرتبة dev و right hand والأدمنستريتر فقط.');
            }
            const payload = buildAdminGroupPanelPayload();
            return message.channel.send(payload);
        }

        const adminCommands = [
            'creategroup',
            'حذف-قروب', 'حذف_قروب',
            'لوحة-قروب', 'لوحة_قروب',
            'لوق-قروب', 'لوق_قروب',
            'تسجيل-قروب-قديم', 'تسجيل_قروب_قديم'
        ];
        if (!adminCommands.includes(cmd)) return;

        if (!isAdmin(message.member)) {
            return message.reply('هذا الأمر مخصص لرتبة dev و right hand والأدمنستريتر فقط.');
        }

        if (cmd === 'لوق-قروب' || cmd === 'لوق_قروب') {
            const targetCh = args[0] ? resolveChannel(guild, args[0]) : message.channel;
            if (!targetCh || targetCh.type !== ChannelType.GuildText) {
                return message.reply('الاستخدام الصحيح: !لوق-قروب [#الروم]');
            }
            db.groupReqLogChannelId = targetCh.id;
            saveDB(db);
            return message.reply(`تم تعيين <#${targetCh.id}> كروم لوق لطلبات إنشاء القروبات.`);
        }

        if (cmd === 'creategroup') {
            const groupName = args[0];
            const leader = await resolveUser(guild, args[1]);
            const deputy = args[2] ? await resolveUser(guild, args[2]) : null;

            if (!groupName || !leader) {
                return message.reply('الاستخدام الصحيح: !creategroup اسم_القروب @المدير [@النائب]');
            }

            const res = await handleCreateGroup(guild, db, groupName, leader, deputy, message.channel.id);
            return message.reply(res.message);
        }

        if (cmd === 'حذف-قروب' || cmd === 'حذف_قروب') {
            const name = args.join(' ').trim();
            if (!name) return message.reply('الاستخدام الصحيح: !حذف-قروب اسم_القروب');

            const group = db.groups[name];
            if (!group) return message.reply('لم يتم العثور على قروب بهذا الاسم.');

            for (const chId of [group.chatId, group.voiceId, group.lbId]) {
                const ch = guild.channels.cache.get(chId);
                if (ch) await ch.delete().catch(() => {});
            }
            delete db.groups[name];
            saveDB(db);

            return message.reply(`تم حذف قروب ${name} وروماته بالكامل.`);
        }

        if (cmd === 'تسجيل-قروب-قديم' || cmd === 'تسجيل_قروب_قديم') {
            const name = args[0];
            const leader = await resolveUser(guild, args[1]);
            const chat = resolveChannel(guild, args[2]);
            const voice = resolveChannel(guild, args[3]);
            const lb = resolveChannel(guild, args[4]);

            if (!name || !leader || !chat || !voice || !lb) {
                return message.reply('الاستخدام الصحيح: !تسجيل-قروب-قديم الاسم @المدير #الشات #الفويس #الليدربورد');
            }

            await registerOldGroupFinal(guild, db, message.author.id, leader.id, {
                groupName: name,
                chatId: chat.id,
                voiceId: voice.id,
                lbId: lb.id
            }, message.channel.id);

            return message.reply(`تم ربط القروب القديم ${name} بنظام البوت بنجاح.`);
        }

        if (cmd === 'لوحة-قروب' || cmd === 'لوحة_قروب') {
            const payload = buildPublicGroupPanelPayload();
            return message.channel.send(payload);
        }
    }

    // ---------------- 2. أوامر مدير القروب ونائبه بالبادئة (+) ----------------
    if (content.startsWith(CONFIG.GROUP_PREFIX)) {
        const withoutPrefix = content.slice(CONFIG.GROUP_PREFIX.length).trim();
        const [cmdRaw, ...args] = withoutPrefix.split(/\s+/);
        const cmd = (cmdRaw || '').toLowerCase();

        const leaderCommands = [
            'تغيير-اسم-القروب', 'تغيير_اسم_القروب',
            'اضافة-عضو-للقروب', 'اضافة_عضو_للقروب',
            'طرد-عضو', 'طرد_عضو',
            'سجن',
            'تايم-اوت', 'تايم_اوت',
            'صلاحية-لعضو', 'صلاحية_لعضو',
            'قفل-الدردشة', 'قفل_الدردشة',
            'فتح-الدردشة', 'فتح_الدردشة',
            'تحديد-نائب-قروب', 'تحديد_نائب_قروب',
            'سحب-نائب-قروب', 'سحب_نائب_قروب'
        ];
        if (!leaderCommands.includes(cmd)) return;

        const userGroup = getUserGroup(db, message.author.id, 'staff');
        if (!userGroup) {
            return message.reply('هذا الأمر متاح لمدير القروب ونائبه فقط.');
        }

        const { name: oldName, data } = userGroup;
        const isGroupLeader = data.leaderId === message.author.id;

        if (cmd === 'تغيير-اسم-القروب' || cmd === 'تغيير_اسم_القروب') {
            if (!isGroupLeader && !isAdmin(message.member)) {
                return message.reply('تغيير اسم القروب متاح لمدير القروب فقط.');
            }
            const newName = args.join(' ').trim();
            if (!newName) return message.reply('الاستخدام الصحيح: +تغيير-اسم-القروب الاسم_الجديد');

            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);
            const lbCh = guild.channels.cache.get(data.lbId);

            if (chatCh) await chatCh.setName(`${newName}・chat`);
            if (voiceCh) await voiceCh.setName(newName);
            if (lbCh) await lbCh.setName(`leaderbored ${newName}`);

            db.groups[newName] = data;
            delete db.groups[oldName];
            saveDB(db);
            await syncGroupLeaderboardChannel(guild, db, newName);

            return message.reply(`تم تغيير اسم القروب من ${oldName} إلى ${newName}.`);
        }

        if (cmd === 'اضافة-عضو-للقروب' || cmd === 'اضافة_عضو_للقروب') {
            const target = await resolveUser(guild, args[0]);
            if (!target) return message.reply('الاستخدام الصحيح: +اضافة-عضو-للقروب @العضو');

            if (!data.members.includes(target.id)) {
                data.members.push(target.id);
                saveDB(db);
            }
            await applyMemberGroupPermissions(guild, data, target.id);
            await sendGroupWelcomeEmbed(guild, oldName, data, target.id);
            return message.reply(`تمت إضافة <@${target.id}> إلى قروب ${oldName} بنجاح.`);
        }

        if (cmd === 'طرد-عضو' || cmd === 'طرد_عضو') {
            const target = await resolveUser(guild, args[0]);
            if (!target) return message.reply('الاستخدام الصحيح: +طرد-عضو @العضو');
            if (target.id === data.leaderId) return message.reply('لا يمكنك طرد مدير القروب.');

            data.members = data.members.filter(id => id !== target.id);
            if (data.deputyId === target.id) data.deputyId = null;
            saveDB(db);

            await removeMemberGroupPermissions(guild, data, target.id);
            return message.reply(`تم طرد <@${target.id}> من قروب ${oldName} وإخفاء الرومات عنه.`);
        }

        if (cmd === 'سجن') {
            const target = await resolveUser(guild, args[0]);
            if (!target) return message.reply('الاستخدام الصحيح: +سجن @العضو [السبب]');

            const reason = args.slice(1).join(' ').trim();
            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);

            if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false, AttachFiles: false });
            if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Speak: false });

            return message.reply(`تم سجن <@${target.id}> داخل القروب${reason ? ` - السبب: ${reason}` : ''}.`);
        }

        if (cmd === 'تايم-اوت' || cmd === 'تايم_اوت') {
            const target = await resolveUser(guild, args[0]);
            const minutes = parseInt(args[1], 10);
            if (!target || !minutes || minutes <= 0) {
                return message.reply('الاستخدام الصحيح: +تايم-اوت @العضو المدة_بالدقائق');
            }

            await applyGroupTimeout(guild, oldName, data, target.id, minutes);
            return message.reply(`تم إعطاء <@${target.id}> تايم اوت داخل القروب فقط لمدة ${minutes} دقيقة.`);
        }

        if (cmd === 'صلاحية-لعضو' || cmd === 'صلاحية_لعضو') {
            const target = await resolveUser(guild, args[0]);
            if (!target) return message.reply('الاستخدام الصحيح: +صلاحية-لعضو @العضو');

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
            if (!isGroupLeader && !isAdmin(message.member)) {
                return message.reply('تعيين النائب متاح لمدير القروب فقط.');
            }
            const deputy = await resolveUser(guild, args[0]);
            if (!deputy) return message.reply('الاستخدام الصحيح: +تحديد-نائب-قروب @النائب');

            data.deputyId = deputy.id;
            if (!data.members.includes(deputy.id)) data.members.push(deputy.id);
            saveDB(db);

            await applyVoiceModeratorPermissions(guild, data, deputy.id);
            await syncPermissionChannelForGroup(guild, data, message.channel.id);
            return message.reply(`تم تعيين <@${deputy.id}> نائباً لمدير قروب ${oldName} وإضافته لصلاحيات التحكم.`);
        }

        if (cmd === 'سحب-نائب-قروب' || cmd === 'سحب_نائب_قروب') {
            if (!isGroupLeader && !isAdmin(message.member)) {
                return message.reply('سحب النيابة متاح لمدير القروب فقط.');
            }
            const target = args[0] ? await resolveUser(guild, args[0]) : null;
            const deputyId = target ? target.id : data.deputyId;
            if (!deputyId || (target && target.id !== data.deputyId)) {
                return message.reply('لا يوجد نائب مطابق لسحب النيابة منه.');
            }

            data.deputyId = null;
            saveDB(db);

            const voiceCh = guild.channels.cache.get(data.voiceId);
            if (voiceCh) {
                await voiceCh.permissionOverwrites.edit(deputyId, {
                    MuteMembers: false,
                    DeafenMembers: false,
                    MoveMembers: false
                }).catch(() => {});
            }

            const permChId = data.permissionChannelId || db.leaderPanelChannelId;
            if (permChId) {
                const permCh = guild.channels.cache.get(permChId);
                if (permCh && !(data.members || []).includes(deputyId)) {
                    await permCh.permissionOverwrites.delete(deputyId).catch(() => {});
                }
            }

            return message.reply(`تم سحب صفة النائب من <@${deputyId}> في قروب ${oldName}.`);
        }
    }
});

// ================= التعامل مع أوامر السلاش والأزرار والنماذج والقوائم =================
client.on('interactionCreate', async interaction => {
    try {
        const db = loadDB();
        const guild = interaction.guild;
        if (!guild) return;

        // ---------------- أوامر السلاش (/) ----------------
        if (interaction.isChatInputCommand()) {
            const { commandName } = interaction;

            if (commandName === 'ليد-بورد') {
                flushActiveVoiceSessionsForGuild(guild, db);
                const embed = buildTopGroupsLeaderboardEmbed(guild, db);
                const sent = await interaction.reply({ embeds: [embed], fetchReply: true });
                db.globalLb = { channelId: sent.channel.id, messageId: sent.id };
                saveDB(db);
                return;
            }

            if (commandName === 'لوق-قروب') {
                if (!isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذا الأمر مخصص للإدارة فقط.', ephemeral: true });
                }
                db.groupReqLogChannelId = interaction.channel.id;
                saveDB(db);
                return interaction.reply({ content: `تم تعيين <#${interaction.channel.id}> كروم لوق لطلبات إنشاء القروبات.`, ephemeral: true });
            }

            if (commandName === 'قروب') {
                if (!isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذا الأمر مخصص لرتبة dev و right hand والأدمنستريتر فقط.', ephemeral: true });
                }
                const payload = buildAdminGroupPanelPayload();
                await interaction.channel.send(payload);
                return interaction.reply({ content: 'تم إرسال لوحة تحكم الإدارة للقروبات.', ephemeral: true });
            }

            if (commandName === 'تحكم-قروبات') {
                const userGroup = getUserGroup(db, interaction.user.id, 'staff');
                if (!userGroup && !isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذه اللوحة مخصصة لمدراء القروبات ونوابهم فقط.', ephemeral: true });
                }
                await syncPermissionChannelForAllGroups(guild, db, interaction.channel.id);
                const payload = buildLeaderGroupPanelPayload();
                await interaction.channel.send(payload);
                return interaction.reply({ content: 'تم إرسال لوحة تحكم القروب.', ephemeral: true });
            }

            if (commandName === 'creategroup') {
                if (!isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذا الأمر مخصص لرتبة dev و right hand والأدمنستريتر فقط.', ephemeral: true });
                }
                await interaction.deferReply({ ephemeral: true });
                const groupName = interaction.options.getString('name');
                const leader = interaction.options.getUser('leader');
                const deputy = interaction.options.getUser('deputy');
                const res = await handleCreateGroup(guild, db, groupName, leader, deputy, interaction.channel.id);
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
                return interaction.editReply(`تم حذف قروب ${name} وروماته بالكامل.`);
            }

            if (commandName === 'لوحة-قروب') {
                if (!isAdmin(interaction.member)) return interaction.reply({ content: 'هذا الأمر لرتبة dev و right hand والأدمنستريتر فقط.', ephemeral: true });
                const payload = buildPublicGroupPanelPayload();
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

                await interaction.deferReply({ ephemeral: true });
                await registerOldGroupFinal(guild, db, interaction.user.id, leader.id, {
                    groupName: name,
                    chatId: chat.id,
                    voiceId: voice.id,
                    lbId: lb.id
                }, interaction.channel.id);
                return interaction.editReply(`تم ربط القروب القديم ${name} بنظام البوت بنجاح.`);
            }

            const userGroup = getUserGroup(db, interaction.user.id, 'staff');
            if (!userGroup) {
                return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب ونائبه فقط.', ephemeral: true });
            }
            const { name: oldName, data } = userGroup;
            const isGroupLeader = data.leaderId === interaction.user.id;

            if (commandName === 'تغيير-اسم-القروب') {
                if (!isGroupLeader && !isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'تغيير اسم القروب متاح لمدير القروب فقط.', ephemeral: true });
                }
                const newName = interaction.options.getString('new_name');
                const chatCh = guild.channels.cache.get(data.chatId);
                const voiceCh = guild.channels.cache.get(data.voiceId);
                const lbCh = guild.channels.cache.get(data.lbId);
                if (chatCh) await chatCh.setName(`${newName}・chat`);
                if (voiceCh) await voiceCh.setName(newName);
                if (lbCh) await lbCh.setName(`leaderbored ${newName}`);
                db.groups[newName] = data;
                delete db.groups[oldName];
                saveDB(db);
                await syncGroupLeaderboardChannel(guild, db, newName);
                return interaction.reply({ content: `تم تغيير اسم القروب من ${oldName} إلى ${newName}.`, ephemeral: true });
            }

            if (commandName === 'اضافة-عضو-للقروب') {
                const target = interaction.options.getUser('member');
                if (!data.members.includes(target.id)) {
                    data.members.push(target.id);
                    saveDB(db);
                }
                await applyMemberGroupPermissions(guild, data, target.id);
                await sendGroupWelcomeEmbed(guild, oldName, data, target.id);
                return interaction.reply({ content: `تمت إضافة <@${target.id}> إلى قروب ${oldName} بنجاح.` });
            }

            if (commandName === 'طرد-عضو') {
                const target = interaction.options.getUser('member');
                if (target.id === data.leaderId) return interaction.reply({ content: 'لا يمكنك طرد مدير القروب.', ephemeral: true });
                data.members = data.members.filter(id => id !== target.id);
                if (data.deputyId === target.id) data.deputyId = null;
                saveDB(db);
                await removeMemberGroupPermissions(guild, data, target.id);
                return interaction.reply({ content: `تم طرد <@${target.id}> من قروب ${oldName} وإخفاء الرومات عنه.` });
            }

            if (commandName === 'سجن') {
                const target = interaction.options.getUser('member');
                const chatCh = guild.channels.cache.get(data.chatId);
                const voiceCh = guild.channels.cache.get(data.voiceId);
                if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false, AttachFiles: false });
                if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Speak: false });
                return interaction.reply({ content: `تم سجن <@${target.id}> داخل القروب.` });
            }

            if (commandName === 'تايم-اوت') {
                const target = interaction.options.getUser('member');
                const minutes = interaction.options.getInteger('minutes');
                await applyGroupTimeout(guild, oldName, data, target.id, minutes);
                return interaction.reply({ content: `تم إعطاء <@${target.id}> تايم اوت داخل القروب فقط لمدة ${minutes} دقيقة.` });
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
                if (!isGroupLeader && !isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'تعيين النائب متاح لمدير القروب فقط.', ephemeral: true });
                }
                const deputy = interaction.options.getUser('deputy');
                data.deputyId = deputy.id;
                if (!data.members.includes(deputy.id)) data.members.push(deputy.id);
                saveDB(db);
                await applyVoiceModeratorPermissions(guild, data, deputy.id);
                await syncPermissionChannelForGroup(guild, data, interaction.channel.id);
                return interaction.reply({ content: `تم تعيين <@${deputy.id}> نائباً لمدير قروب ${oldName} وإضافته لصلاحيات التحكم.` });
            }

            if (commandName === 'سحب-نائب-قروب') {
                if (!isGroupLeader && !isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'سحب النيابة متاح لمدير القروب فقط.', ephemeral: true });
                }
                const target = interaction.options.getUser('deputy');
                const deputyId = target ? target.id : data.deputyId;
                if (!deputyId || (target && target.id !== data.deputyId)) {
                    return interaction.reply({ content: 'لا يوجد نائب مطابق لسحب النيابة منه.', ephemeral: true });
                }
                data.deputyId = null;
                saveDB(db);
                const voiceCh = guild.channels.cache.get(data.voiceId);
                if (voiceCh) {
                    await voiceCh.permissionOverwrites.edit(deputyId, {
                        MuteMembers: false,
                        DeafenMembers: false,
                        MoveMembers: false
                    }).catch(() => {});
                }
                const permChId = data.permissionChannelId || db.leaderPanelChannelId;
                if (permChId) {
                    const permCh = guild.channels.cache.get(permChId);
                    if (permCh && !(data.members || []).includes(deputyId)) {
                        await permCh.permissionOverwrites.delete(deputyId).catch(() => {});
                    }
                }
                return interaction.reply({ content: `تم سحب صفة النائب من <@${deputyId}> في قروب ${oldName}.` });
            }
        }

        // ---------------- الأزرار ----------------
        if (interaction.isButton()) {
            const { customId } = interaction;

            if (customId === 'admin_btn_create_group') {
                if (!isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذا الزر مخصص للإدارة فقط.', ephemeral: true });
                }

                const modal = new ModalBuilder()
                    .setCustomId('m_create_group')
                    .setTitle('إنشاء قروب جديد');

                const nameInput = new TextInputBuilder()
                    .setCustomId('inp_group_name')
                    .setLabel('اسم القروب')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                const leaderInput = new TextInputBuilder()
                    .setCustomId('inp_leader_user')
                    .setLabel('يوزر أو آيدي مدير القروب')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                const deputyInput = new TextInputBuilder()
                    .setCustomId('inp_deputy_user')
                    .setLabel('يوزر أو آيدي النائب (اختياري)')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false);

                modal.addComponents(
                    new ActionRowBuilder().addComponents(nameInput),
                    new ActionRowBuilder().addComponents(leaderInput),
                    new ActionRowBuilder().addComponents(deputyInput)
                );

                return interaction.showModal(modal);
            }

            if (customId === 'admin_btn_delete_group') {
                if (!isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذا الزر مخصص للإدارة فقط.', ephemeral: true });
                }
                const groupNames = Object.keys(db.groups);
                if (groupNames.length === 0) {
                    return interaction.reply({ content: 'لا توجد قروبات مسجلة لحذفها.', ephemeral: true });
                }

                const selectMenu = new StringSelectMenuBuilder()
                    .setCustomId('select_admin_delete_group')
                    .setPlaceholder('اختر القروب المراد حذفه')
                    .addOptions(
                        groupNames.slice(0, 25).map(name => ({
                            label: name,
                            value: name,
                            description: `حذف قروب ${name} وروماته`
                        }))
                    );

                const row = new ActionRowBuilder().addComponents(selectMenu);
                return interaction.reply({ content: 'حدد القروب المراد حذفه:', components: [row], ephemeral: true });
            }

            if (customId === 'admin_btn_register_old') {
                if (!isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذا الزر مخصص للإدارة فقط.', ephemeral: true });
                }

                const modal = new ModalBuilder()
                    .setCustomId('m_old_group')
                    .setTitle('تسجيل قروب قديم');

                const nameInput = new TextInputBuilder()
                    .setCustomId('inp_old_group_name')
                    .setLabel('اسم القروب')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                modal.addComponents(new ActionRowBuilder().addComponents(nameInput));
                return interaction.showModal(modal);
            }

            if (customId === 'old_step_mention_leader') {
                if (!isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذا الإجراء مخصص للإدارة فقط.', ephemeral: true });
                }
                let draft = pendingOldGroupDrafts.get(`${guild.id}:${interaction.user.id}`);
                if (!draft) {
                    draft = { groupName: 'قروب قديم', chatId: null, voiceId: null, lbId: null, step: 'await_leader_mention' };
                } else {
                    draft.step = 'await_leader_mention';
                }
                pendingOldGroupDrafts.set(`${guild.id}:${interaction.user.id}`, draft);

                return interaction.reply({
                    content: `منشن الآن العضو الذي سيكون مدير القروب **${draft.groupName}** في الشات ليتم اعتماده مباشرة.`,
                    ephemeral: true
                });
            }

            if (customId === 'mgr_btn_guide') {
                return interaction.reply({ embeds: [buildLeaderButtonsGuideEmbed()], ephemeral: true });
            }

            if (customId.startsWith('mgr_to_clear_')) {
                const restPart = customId.replace('mgr_to_clear_', '');
                const parts = restPart.split('_');
                const targetUserId = parts[0];
                const groupName = parts.slice(1).join('_');
                const groupData = db.groups[groupName];

                if (!groupData) {
                    return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });
                }

                await clearGroupTimeout(guild, groupName, groupData, targetUserId);
                return interaction.reply({
                    content: `تم فك التايم اوت عن <@${targetUserId}> داخل قروب **${groupName}**.`,
                    ephemeral: true
                });
            }

            if (customId.startsWith('mgr_btn_')) {
                const userGroup = getUserGroup(db, interaction.user.id, 'staff');
                if (!userGroup && !isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'هذه الأزرار مخصصة لمدير القروب ونائبه فقط.', ephemeral: true });
                }
                const activeGroup = userGroup || Object.entries(db.groups).map(([name, data]) => ({ name, data }))[0];
                if (!activeGroup) {
                    return interaction.reply({ content: 'لا يوجد قروب نشط حاليا.', ephemeral: true });
                }

                if (customId === 'mgr_btn_timeout_member') {
                    const groupMemberIds = [...new Set(activeGroup.data.members || [])].filter(
                        id => id !== activeGroup.data.leaderId && id !== activeGroup.data.deputyId
                    );

                    if (groupMemberIds.length === 0) {
                        return interaction.reply({ content: 'لا يوجد أعضاء في القروب لتطبيق التايم اوت عليهم.', ephemeral: true });
                    }

                    const options = [];
                    for (const mId of groupMemberIds.slice(0, 25)) {
                        const mObj = await guild.members.fetch(mId).catch(() => null);
                        options.push({
                            label: mObj ? mObj.displayName.slice(0, 100) : mId,
                            value: mId,
                            description: `تحديد تايم اوت أو فكه داخل ${activeGroup.name}`.slice(0, 100)
                        });
                    }

                    const selectMenu = new StringSelectMenuBuilder()
                        .setCustomId(`mgr_select_timeout_target_${activeGroup.name}`)
                        .setPlaceholder('اختر العضو من قروبك')
                        .addOptions(options);

                    return interaction.reply({
                        content: `اختر العضو من قروب **${activeGroup.name}** لتحديد التايم اوت أو فكه:`,
                        components: [new ActionRowBuilder().addComponents(selectMenu)],
                        ephemeral: true
                    });
                }

                if (customId === 'mgr_btn_add_member') {
                    const menu = new UserSelectMenuBuilder()
                        .setCustomId(`mgr_select_add_${activeGroup.name}`)
                        .setPlaceholder('اختر العضو لإضافته إلى القروب')
                        .setMinValues(1)
                        .setMaxValues(1);
                    return interaction.reply({ content: 'اختر العضو من قائمة أعضاء السيرفر:', components: [new ActionRowBuilder().addComponents(menu)], ephemeral: true });
                }

                if (customId === 'mgr_btn_kick_member') {
                    const menu = new UserSelectMenuBuilder()
                        .setCustomId(`mgr_select_kick_${activeGroup.name}`)
                        .setPlaceholder('اختر العضو لطرده من القروب')
                        .setMinValues(1)
                        .setMaxValues(1);
                    return interaction.reply({ content: 'اختر العضو من قائمة أعضاء السيرفر:', components: [new ActionRowBuilder().addComponents(menu)], ephemeral: true });
                }

                if (customId === 'mgr_btn_set_deputy') {
                    const menu = new UserSelectMenuBuilder()
                        .setCustomId(`mgr_select_deputy_${activeGroup.name}`)
                        .setPlaceholder('اختر العضو لتعيينه نائبا للقروب')
                        .setMinValues(1)
                        .setMaxValues(1);
                    return interaction.reply({ content: 'اختر النائب من قائمة أعضاء السيرفر:', components: [new ActionRowBuilder().addComponents(menu)], ephemeral: true });
                }

                if (customId === 'mgr_btn_remove_deputy') {
                    const menu = new UserSelectMenuBuilder()
                        .setCustomId(`mgr_select_rmdeputy_${activeGroup.name}`)
                        .setPlaceholder('اختر العضو لسحب النيابة منه')
                        .setMinValues(1)
                        .setMaxValues(1);
                    return interaction.reply({ content: 'اختر العضو لسحب صفة النائب منه:', components: [new ActionRowBuilder().addComponents(menu)], ephemeral: true });
                }

                if (customId === 'mgr_btn_perm_member') {
                    const menu = new UserSelectMenuBuilder()
                        .setCustomId(`mgr_select_perm_${activeGroup.name}`)
                        .setPlaceholder('اختر العضو لمنحه صلاحية إضافية')
                        .setMinValues(1)
                        .setMaxValues(1);
                    return interaction.reply({ content: 'اختر العضو من قائمة أعضاء السيرفر:', components: [new ActionRowBuilder().addComponents(menu)], ephemeral: true });
                }

                if (customId === 'mgr_btn_rename') {
                    const modal = new ModalBuilder()
                        .setCustomId(`mgr_modal_rename_${activeGroup.name}`)
                        .setTitle('تغيير اسم القروب');
                    const inp = new TextInputBuilder()
                        .setCustomId('inp_new_group_name')
                        .setLabel('الاسم الجديد للقروب')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true);
                    modal.addComponents(new ActionRowBuilder().addComponents(inp));
                    return interaction.showModal(modal);
                }

                if (customId === 'mgr_btn_lock_chat' || customId === 'mgr_btn_unlock_chat') {
                    const isLock = customId === 'mgr_btn_lock_chat';
                    const chatCh = guild.channels.cache.get(activeGroup.data.chatId);
                    if (chatCh) {
                        for (const mId of activeGroup.data.members) {
                            if (mId !== activeGroup.data.leaderId && mId !== activeGroup.data.deputyId) {
                                await chatCh.permissionOverwrites.edit(mId, { SendMessages: !isLock }).catch(() => {});
                            }
                        }
                    }
                    return interaction.reply({ content: isLock ? 'تم قفل الدردشة عن أعضاء القروب.' : 'تم فتح الدردشة لأعضاء القروب.', ephemeral: true });
                }
            }

            if (customId === 'btn_list_groups') {
                const groupNames = Object.keys(db.groups);
                if (groupNames.length === 0) {
                    return interaction.reply({ content: 'لا توجد قروبات مسجلة حاليا.', ephemeral: true });
                }

                const listText = groupNames.map((gName, index) => {
                    const g = db.groups[gName];
                    const st = calculateGroupScore(g);
                    return `${index + 1}. **${gName}** — **${st.score}** نقطة\nالمدير: <@${g.leaderId}> | الأعضاء: \`${g.members ? g.members.length : 1}\` | الرسائل: \`${st.totalMessages}\``;
                }).join('\n\n');

                const embed = new EmbedBuilder()
                    .setColor('#18181b')
                    .setTitle('قائمة القروبات المتاحة في السيرفر')
                    .setDescription(listText);

                return interaction.reply({ embeds: [embed], ephemeral: true });
            }

            if (customId === 'btn_join_request') {
                const groupNames = Object.keys(db.groups);
                if (groupNames.length === 0) {
                    return interaction.reply({ content: 'لا توجد قروبات متاحة للتقديم حاليا.', ephemeral: true });
                }

                const selectMenu = new StringSelectMenuBuilder()
                    .setCustomId('select_group_to_join')
                    .setPlaceholder('اختر القروب الذي ترغب بالانضمام إليه')
                    .addOptions(
                        groupNames.slice(0, 25).map(name => ({
                            label: name,
                            value: name,
                            description: `التقديم للانضمام إلى قروب ${name}`
                        }))
                    );

                const row = new ActionRowBuilder().addComponents(selectMenu);
                return interaction.reply({ content: 'حدد القروب المطلوب:', components: [row], ephemeral: true });
            }

            if (customId === 'btn_visit_group') {
                const groupNames = Object.keys(db.groups);
                if (groupNames.length === 0) {
                    return interaction.reply({ content: 'لا توجد قروبات متاحة للزيارة حالياً.', ephemeral: true });
                }

                const selectMenu = new StringSelectMenuBuilder()
                    .setCustomId('select_group_to_visit')
                    .setPlaceholder('اختر القروب الذي تريد زيارته')
                    .addOptions(
                        groupNames.slice(0, 25).map(name => ({
                            label: name,
                            value: name,
                            description: `اختيار قروب ${name} لتحديد مدة الزيارة`
                        }))
                    );

                return interaction.reply({
                    content: 'اختر القروب المطلوب زيارته:',
                    components: [new ActionRowBuilder().addComponents(selectMenu)],
                    ephemeral: true
                });
            }

            if (customId === 'btn_create_group_ticket') {
                const modal = new ModalBuilder()
                    .setCustomId('m_req_group')
                    .setTitle('طلب إنشاء قروب جديد');

                const userInput = new TextInputBuilder()
                    .setCustomId('inp_req_username')
                    .setLabel('اسم اليوزر')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                const groupNameInput = new TextInputBuilder()
                    .setCustomId('inp_req_group_name')
                    .setLabel('اسم القروب')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true);

                modal.addComponents(
                    new ActionRowBuilder().addComponents(userInput),
                    new ActionRowBuilder().addComponents(groupNameInput)
                );

                return interaction.showModal(modal);
            }

            if (customId.startsWith('accept_visit_') || customId.startsWith('reject_visit_')) {
                const isAccept = customId.startsWith('accept_visit_');
                const parts = customId.split('_');
                const visitorId = parts[2];
                const durationMs = parseInt(parts[3], 10);
                const groupName = parts.slice(4).join('_');

                const group = db.groups[groupName];
                if (!group) return interaction.reply({ content: 'هذا القروب لم يعد موجوداً.', ephemeral: true });

                if (interaction.user.id !== group.leaderId && interaction.user.id !== group.deputyId && !isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'فقط مدير القروب أو نائبه يمكنهم قبول أو رفض طلبات الزيارة.', ephemeral: true });
                }

                const visitor = await guild.members.fetch(visitorId).catch(() => null);
                if (!visitor) return interaction.reply({ content: 'العضو غادر السيرفر.', ephemeral: true });

                if (!isAccept) {
                    try {
                        await visitor.send(`تم رفض طلب زيارتك لقروب **${groupName}**.`);
                    } catch (err) {}
                    return interaction.update({
                        content: `تم رفض طلب زيارة <@${visitorId}> بواسطة <@${interaction.user.id}>.`,
                        components: []
                    });
                }

                await applyMemberGroupPermissions(guild, group, visitorId);

                const endsAt = Date.now() + durationMs;
                const daysVal = durationMs / (24 * 60 * 60 * 1000);
                const durationLabel = Number.isInteger(daysVal) && daysVal >= 1
                    ? (daysVal === 1 ? '1 يوم' : `${daysVal} أيام`)
                    : `${Math.max(1, Math.round(durationMs / 60000))} دقيقة`;

                const visitKey = `${guild.id}:${groupName}:${visitorId}`;
                db.visits[visitKey] = {
                    guildId: guild.id,
                    groupName,
                    visitorId,
                    durationLabel,
                    endsAt
                };
                saveDB(db);
                scheduleGroupVisitExpiration(guild, visitKey, endsAt);

                try {
                    await visitor.send(`تم قبول زيارتك لقروب **${groupName}** لمدة **${durationLabel}**، وسيتم إخراجك تلقائياً بعد انتهاء المدة.`);
                } catch (err) {}

                return interaction.update({
                    content: `تم قبول زيارة <@${visitorId}> لقروب **${groupName}** لمدة **${durationLabel}** (ينتهي <t:${Math.floor(endsAt / 1000)}:R>).`,
                    components: []
                });
            }

            if (customId.startsWith('accept_req_') || customId.startsWith('reject_req_')) {
                const parts = customId.split('_');
                const action = parts[0];
                const applicantId = parts[2];
                const groupName = parts.slice(3).join('_');

                const group = db.groups[groupName];
                if (!group) return interaction.reply({ content: 'هذا القروب لم يعد موجودا.', ephemeral: true });

                if (interaction.user.id !== group.leaderId && interaction.user.id !== group.deputyId && !isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'فقط مدير القروب أو نائبه يمكنهم قبول أو رفض الطلبات.', ephemeral: true });
                }

                const applicant = await guild.members.fetch(applicantId).catch(() => null);
                if (!applicant) return interaction.reply({ content: 'العضو غادر السيرفر.', ephemeral: true });

                if (action === 'accept') {
                    if (!group.members.includes(applicantId)) {
                        group.members.push(applicantId);
                        saveDB(db);
                    }

                    await applyMemberGroupPermissions(guild, group, applicantId);
                    await sendGroupWelcomeEmbed(guild, groupName, group, applicantId);

                    try {
                        await applicant.send(`تمت الموافقة على طلبك والانضمام إلى قروب ${groupName}`);
                    } catch (err) {}

                    await interaction.update({ content: `تم قبول طلب <@${applicantId}> بواسطة <@${interaction.user.id}>.`, components: [] });
                } else {
                    try {
                        await applicant.send(`تم رفض طلبك للانضمام إلى قروب ${groupName}`);
                    } catch (err) {}

                    await interaction.update({ content: `تم رفض طلب <@${applicantId}> بواسطة <@${interaction.user.id}>.`, components: [] });
                }
            }
        }

        // ---------------- قوائم اختيار الرومات (ChannelSelectMenu) ----------------
        if (interaction.isChannelSelectMenu()) {
            const draftKey = `${guild.id}:${interaction.user.id}`;
            let draft = pendingOldGroupDrafts.get(draftKey);
            if (!draft) {
                draft = { groupName: 'قروب قديم', chatId: null, voiceId: null, lbId: null, step: 'pick_channels' };
            }

            if (interaction.customId === 'old_pick_chat') {
                draft.chatId = interaction.values[0];
                pendingOldGroupDrafts.set(draftKey, draft);
                return interaction.update({
                    content:
                        `قروب **${draft.groupName}** — تم تحديد الشات: <#${draft.chatId}>` +
                        `${draft.voiceId ? ` | الفويس: <#${draft.voiceId}>` : ''}` +
                        `${draft.lbId ? ` | الليدربورد: <#${draft.lbId}>` : ''}`,
                    components: interaction.message.components
                });
            }

            if (interaction.customId === 'old_pick_voice') {
                draft.voiceId = interaction.values[0];
                pendingOldGroupDrafts.set(draftKey, draft);
                return interaction.update({
                    content:
                        `قروب **${draft.groupName}**` +
                        `${draft.chatId ? ` | الشات: <#${draft.chatId}>` : ''}` +
                        ` | الفويس: <#${draft.voiceId}>` +
                        `${draft.lbId ? ` | الليدربورد: <#${draft.lbId}>` : ''}`,
                    components: interaction.message.components
                });
            }

            if (interaction.customId === 'old_pick_lb') {
                draft.lbId = interaction.values[0];
                draft.step = 'await_leader_mention';
                pendingOldGroupDrafts.set(draftKey, draft);

                const leaderPicker = new UserSelectMenuBuilder()
                    .setCustomId('old_pick_leader_user')
                    .setPlaceholder('اختر مدير القروب من القائمة')
                    .setMinValues(1)
                    .setMaxValues(1);

                const mentionBtn = new ButtonBuilder()
                    .setCustomId('old_step_mention_leader')
                    .setLabel('منشن مدير القروب في الشات')
                    .setStyle(ButtonStyle.Secondary);

                return interaction.update({
                    content:
                        `تم تحديد الرومات لقروب **${draft.groupName}**:\n` +
                        `${draft.chatId ? `الشات: <#${draft.chatId}> | ` : ''}` +
                        `${draft.voiceId ? `الفويس: <#${draft.voiceId}> | ` : ''}` +
                        `الليدربورد: <#${draft.lbId}>\n` +
                        `اختر مدير القروب الآن من القائمة أو اضغط الزر لمنشنته في الشات:`,
                    components: [
                        new ActionRowBuilder().addComponents(leaderPicker),
                        new ActionRowBuilder().addComponents(mentionBtn)
                    ]
                });
            }
        }

        // ---------------- قوائم اختيار الأعضاء (UserSelectMenu) ----------------
        if (interaction.isUserSelectMenu()) {
            const selectedUserId = interaction.values[0];
            const targetUser = await guild.members.fetch(selectedUserId).then(m => m.user).catch(() => null);
            if (!targetUser) return interaction.reply({ content: 'تعذر العثور على العضو.', ephemeral: true });

            if (interaction.customId === 'old_pick_leader_user') {
                const draftKey = `${guild.id}:${interaction.user.id}`;
                let draft = pendingOldGroupDrafts.get(draftKey);
                if (!draft) {
                    draft = {
                        groupName: 'قروب قديم',
                        chatId: interaction.channelId,
                        voiceId: interaction.channelId,
                        lbId: interaction.channelId,
                        step: 'done'
                    };
                }
                if (!draft.chatId) draft.chatId = interaction.channelId;
                if (!draft.voiceId) draft.voiceId = interaction.channelId;
                if (!draft.lbId) draft.lbId = interaction.channelId;

                await registerOldGroupFinal(guild, db, interaction.user.id, targetUser.id, draft, interaction.channelId);
                return interaction.update({
                    content:
                        `تم اعتماد <@${targetUser.id}> مديراً لقروب **${draft.groupName}** وربط القروب بنجاح.\n` +
                        `الشات: <#${draft.chatId}> | الفويس: <#${draft.voiceId}> | الليدربورد: <#${draft.lbId}>`,
                    components: []
                });
            }

            if (interaction.customId.startsWith('mgr_select_add_')) {
                const groupName = interaction.customId.replace('mgr_select_add_', '');
                const group = db.groups[groupName];
                if (!group) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });

                const wasMember = (group.members || []).includes(targetUser.id);
                if (!group.members) group.members = [];
                if (!wasMember) {
                    group.members.push(targetUser.id);
                    saveDB(db);
                }
                await applyMemberGroupPermissions(guild, group, targetUser.id);
                if (!wasMember) {
                    await sendGroupWelcomeEmbed(guild, groupName, group, targetUser.id);
                }
                return interaction.reply({
                    content:
                        `تمت إضافة <@${targetUser.id}> إلى قروب **${groupName}** بنجاح:\n` +
                        `- الشات: خاص بالأعضاء + إرسال رسائل وصور وفويس ريكورد\n` +
                        `- الفويس: ظاهر للعامة والدخول للمتضافين فقط (كل الصلاحيات ما عدا الميوت والديفن والديسكونكت)\n` +
                        `- الليدربورد: مخفي عن العامة ويظهر لأعضاء القروب والمدير فقط بدون إرسال رسائل`,
                    ephemeral: true
                });
            }

            if (interaction.customId.startsWith('mgr_select_kick_')) {
                const groupName = interaction.customId.replace('mgr_select_kick_', '');
                const group = db.groups[groupName];
                if (!group) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });
                if (targetUser.id === group.leaderId) return interaction.reply({ content: 'لا يمكن طرد مدير القروب.', ephemeral: true });

                group.members = (group.members || []).filter(id => id !== targetUser.id);
                if (group.deputyId === targetUser.id) group.deputyId = null;
                saveDB(db);

                await removeMemberGroupPermissions(guild, group, targetUser.id);
                return interaction.reply({ content: `تم طرد <@${targetUser.id}> من قروب ${groupName}.`, ephemeral: true });
            }

            if (interaction.customId.startsWith('mgr_select_deputy_')) {
                const groupName = interaction.customId.replace('mgr_select_deputy_', '');
                const group = db.groups[groupName];
                if (!group) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });

                group.deputyId = targetUser.id;
                if (!group.members) group.members = [];
                if (!group.members.includes(targetUser.id)) group.members.push(targetUser.id);
                saveDB(db);

                await applyVoiceModeratorPermissions(guild, group, targetUser.id);
                await syncPermissionChannelForGroup(guild, group, interaction.channelId);
                return interaction.reply({ content: `تم تعيين <@${targetUser.id}> نائبا لقروب ${groupName} وإضافته لصلاحيات التحكم.`, ephemeral: true });
            }

            if (interaction.customId.startsWith('mgr_select_rmdeputy_')) {
                const groupName = interaction.customId.replace('mgr_select_rmdeputy_', '');
                const group = db.groups[groupName];
                if (!group) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });
                if (group.deputyId !== targetUser.id) {
                    return interaction.reply({ content: 'هذا العضو ليس نائبا حاليا لهذا القروب.', ephemeral: true });
                }

                group.deputyId = null;
                saveDB(db);

                const voiceCh = guild.channels.cache.get(group.voiceId);
                if (voiceCh) {
                    await voiceCh.permissionOverwrites.edit(targetUser.id, {
                        MuteMembers: false,
                        DeafenMembers: false,
                        MoveMembers: false
                    }).catch(() => {});
                }

                const permChId = group.permissionChannelId || db.leaderPanelChannelId || interaction.channelId;
                if (permChId) {
                    const permCh = guild.channels.cache.get(permChId);
                    if (permCh && !(group.members || []).includes(targetUser.id)) {
                        await permCh.permissionOverwrites.delete(targetUser.id).catch(() => {});
                    }
                }
                return interaction.reply({ content: `تم سحب صفة النائب من <@${targetUser.id}> في قروب ${groupName}.`, ephemeral: true });
            }

            if (interaction.customId.startsWith('mgr_select_perm_')) {
                const groupName = interaction.customId.replace('mgr_select_perm_', '');
                const group = db.groups[groupName];
                if (!group) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });

                const chatCh = guild.channels.cache.get(group.chatId);
                if (chatCh) {
                    await chatCh.permissionOverwrites.edit(targetUser.id, {
                        AttachFiles: true,
                        EmbedLinks: true,
                        ManageMessages: true,
                        ...(PermissionsBitField.Flags.SendVoiceMessages ? { SendVoiceMessages: true } : {})
                    });
                }
                return interaction.reply({ content: `تم منح <@${targetUser.id}> صلاحيات إضافية في شات القروب.`, ephemeral: true });
            }
        }

        // ---------------- قوائم الاختيار النصية (StringSelectMenu) ----------------
        if (interaction.isStringSelectMenu()) {
            if (interaction.customId === 'select_admin_delete_group') {
                if (!isAdmin(interaction.member)) return interaction.reply({ content: 'غير مصرح لك.', ephemeral: true });
                const name = interaction.values[0];
                const group = db.groups[name];
                if (!group) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });

                await interaction.deferReply({ ephemeral: true });
                for (const chId of [group.chatId, group.voiceId, group.lbId]) {
                    const ch = guild.channels.cache.get(chId);
                    if (ch) await ch.delete().catch(() => {});
                }
                delete db.groups[name];
                saveDB(db);
                return interaction.editReply(`تم حذف قروب ${name} وروماته بالكامل.`);
            }

            if (interaction.customId === 'select_group_to_visit') {
                const selectedGroup = interaction.values[0];
                const durationMenu = new StringSelectMenuBuilder()
                    .setCustomId(`select_visit_duration_${selectedGroup}`)
                    .setPlaceholder('اختر مدة الزيارة')
                    .addOptions(
                        VISIT_DURATION_OPTIONS.map(opt => ({
                            label: opt.label,
                            value: opt.value,
                            description: opt.description
                        }))
                    );

                return interaction.reply({
                    content: `القروب المختار: **${selectedGroup}** — حدد مدة الزيارة من القائمة:`,
                    components: [new ActionRowBuilder().addComponents(durationMenu)],
                    ephemeral: true
                });
            }

            if (interaction.customId.startsWith('select_visit_duration_')) {
                const groupName = interaction.customId.replace('select_visit_duration_', '');
                const group = db.groups[groupName];
                if (!group) {
                    return interaction.reply({ content: 'هذا القروب لم يعد موجوداً.', ephemeral: true });
                }

                const chosenValue = interaction.values[0];
                const chosenOpt = VISIT_DURATION_OPTIONS.find(o => o.value === chosenValue);
                if (!chosenOpt) {
                    return interaction.reply({ content: 'مدة الزيارة غير صالحة.', ephemeral: true });
                }

                const embed = new EmbedBuilder()
                    .setColor('#18181b')
                    .setTitle(`طلب زيارة لقروب ${groupName}`)
                    .setDescription(`العضو <@${interaction.user.id}> طلب أن يأتي زيارة لقروبك.`)
                    .addFields(
                        { name: 'العضو', value: `<@${interaction.user.id}>`, inline: true },
                        { name: 'مدة الزيارة', value: chosenOpt.label, inline: true }
                    )
                    .setTimestamp();

                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`accept_visit_${interaction.user.id}_${chosenOpt.ms}_${groupName}`)
                        .setLabel('تاكيد')
                        .setStyle(ButtonStyle.Secondary),
                    new ButtonBuilder()
                        .setCustomId(`reject_visit_${interaction.user.id}_${chosenOpt.ms}_${groupName}`)
                        .setLabel('رفض')
                        .setStyle(ButtonStyle.Secondary)
                );

                const chatCh = guild.channels.cache.get(group.chatId);
                if (chatCh) {
                    const mentions = `<@${group.leaderId}> ${group.deputyId ? `<@${group.deputyId}>` : ''}`;
                    await chatCh.send({ content: mentions, embeds: [embed], components: [row] });
                }

                return interaction.reply({
                    content: `تم إرسال طلب زيارتك لقروب **${groupName}** لمدة **${chosenOpt.label}**.`,
                    ephemeral: true
                });
            }

            if (interaction.customId.startsWith('mgr_select_timeout_target_')) {
                const groupName = interaction.customId.replace('mgr_select_timeout_target_', '');
                const targetUserId = interaction.values[0];

                const durationMenu = new StringSelectMenuBuilder()
                    .setCustomId(`mgr_select_timeout_mins_${groupName}_${targetUserId}`)
                    .setPlaceholder('اختر مدة التايم اوت داخل القروب')
                    .addOptions(
                        TIMEOUT_DURATION_OPTIONS.map(opt => ({
                            label: opt.label,
                            value: opt.value,
                            description: opt.description
                        }))
                    );

                const clearBtn = new ButtonBuilder()
                    .setCustomId(`mgr_to_clear_${targetUserId}_${groupName}`)
                    .setLabel('فك تايم اوت')
                    .setStyle(ButtonStyle.Secondary);

                return interaction.reply({
                    content: `العضو المحدد: <@${targetUserId}> داخل قروب **${groupName}** — اختر المدة من القائمة أو اضغط فك تايم اوت:`,
                    components: [
                        new ActionRowBuilder().addComponents(durationMenu),
                        new ActionRowBuilder().addComponents(clearBtn)
                    ],
                    ephemeral: true
                });
            }

            if (interaction.customId.startsWith('mgr_select_timeout_mins_')) {
                const restPart = interaction.customId.replace('mgr_select_timeout_mins_', '');
                const parts = restPart.split('_');
                const targetUserId = parts[parts.length - 1];
                const groupName = parts.slice(0, -1).join('_');
                const groupData = db.groups[groupName];

                if (!groupData) {
                    return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });
                }

                const chosenMins = parseInt(interaction.values[0], 10);
                const chosenOpt = TIMEOUT_DURATION_OPTIONS.find(o => o.minutes === chosenMins);
                if (!chosenOpt) {
                    return interaction.reply({ content: 'مدة التايم اوت غير صالحة.', ephemeral: true });
                }

                await applyGroupTimeout(guild, groupName, groupData, targetUserId, chosenOpt.minutes);
                return interaction.reply({
                    content: `تم تطبيق تايم اوت على <@${targetUserId}> داخل قروب **${groupName}** فقط لمدة **${chosenOpt.label}**.`,
                    ephemeral: true
                });
            }

            if (interaction.customId === 'select_group_to_join') {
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
        }

        // ---------------- النماذج المنبثقة (ModalSubmit) ----------------
        if (interaction.isModalSubmit()) {
            if (interaction.customId === 'm_create_group') {
                if (!isAdmin(interaction.member)) return interaction.reply({ content: 'غير مصرح لك.', ephemeral: true });
                await interaction.deferReply({ ephemeral: true });

                const groupName = interaction.fields.getTextInputValue('inp_group_name').trim();
                const leaderRaw = interaction.fields.getTextInputValue('inp_leader_user').trim();
                const deputyRaw = interaction.fields.getTextInputValue('inp_deputy_user').trim();

                const leader = await resolveUser(guild, leaderRaw);
                if (!leader) {
                    return interaction.editReply('لم يتم العثور على المدير في السيرفر، تأكد من اليوزر أو الآيدي.');
                }
                const deputy = deputyRaw ? await resolveUser(guild, deputyRaw) : null;

                const res = await handleCreateGroup(guild, db, groupName, leader, deputy, interaction.channelId);
                return interaction.editReply(res.message);
            }

            if (interaction.customId === 'm_old_group') {
                if (!isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'غير مصرح لك.', ephemeral: true });
                }

                const groupName = interaction.fields.getTextInputValue('inp_old_group_name').trim();
                pendingOldGroupDrafts.set(`${guild.id}:${interaction.user.id}`, {
                    groupName,
                    chatId: null,
                    voiceId: null,
                    lbId: null,
                    step: 'pick_channels'
                });

                const chatSelect = new ChannelSelectMenuBuilder()
                    .setCustomId('old_pick_chat')
                    .setPlaceholder('1. اختر روم الشات الخاص بالقروب')
                    .setChannelTypes([ChannelType.GuildText]);

                const voiceSelect = new ChannelSelectMenuBuilder()
                    .setCustomId('old_pick_voice')
                    .setPlaceholder('2. اختر الروم الصوتي الخاص بالقروب')
                    .setChannelTypes([ChannelType.GuildVoice]);

                const lbSelect = new ChannelSelectMenuBuilder()
                    .setCustomId('old_pick_lb')
                    .setPlaceholder('3. اختر روم الليدربورد الخاص بالقروب')
                    .setChannelTypes([ChannelType.GuildText]);

                return interaction.reply({
                    content: `حدد رومات قروب **${groupName}** من القوائم أدناه بالترتيب (الشات، الفويس، ثم الليدربورد):`,
                    components: [
                        new ActionRowBuilder().addComponents(chatSelect),
                        new ActionRowBuilder().addComponents(voiceSelect),
                        new ActionRowBuilder().addComponents(lbSelect)
                    ],
                    ephemeral: true
                });
            }

            if (interaction.customId === 'm_req_group') {
                await interaction.deferReply({ ephemeral: true });

                const reqUsername = interaction.fields.getTextInputValue('inp_req_username').trim();
                const reqGroupName = interaction.fields.getTextInputValue('inp_req_group_name').trim();

                const logChannelId = db.groupReqLogChannelId;
                if (!logChannelId) {
                    return interaction.editReply('لم يتم تحديد روم اللوق بعد؛ استخدم الأمر `!لوق-قروب` داخل روم اللوق أولاً.');
                }

                const logChannel = guild.channels.cache.get(logChannelId);
                if (!logChannel || logChannel.type !== ChannelType.GuildText) {
                    return interaction.editReply('روم اللوق المحدد غير موجود حالياً.');
                }

                const embed = new EmbedBuilder()
                    .setColor('#18181b')
                    .setTitle('طلب إنشاء قروب جديد')
                    .setDescription(`مقدم الطلب: <@${interaction.user.id}>`)
                    .addFields(
                        { name: 'اسم اليوزر المدخل', value: reqUsername || interaction.user.username, inline: true },
                        { name: 'اسم القروب المطلوب', value: reqGroupName || 'غير محدد', inline: true },
                        { name: 'الحالة', value: 'بانتظار مراجعة الإدارة للإنشاء أو الرفض', inline: false }
                    )
                    .setTimestamp();

                await logChannel.send({
                    content: `<@${interaction.user.id}>`,
                    embeds: [embed]
                });

                return interaction.editReply('تم إرسال طلب إنشاء القروب إلى روم اللوق بنجاح.');
            }

            if (interaction.customId.startsWith('mgr_modal_rename_')) {
                const oldName = interaction.customId.replace('mgr_modal_rename_', '');
                const data = db.groups[oldName];
                if (!data) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });

                if (data.leaderId !== interaction.user.id && !isAdmin(interaction.member)) {
                    return interaction.reply({ content: 'تغيير اسم القروب متاح لمدير القروب فقط.', ephemeral: true });
                }

                const newName = interaction.fields.getTextInputValue('inp_new_group_name').trim();
                if (!newName) return interaction.reply({ content: 'يرجى إدخال اسم جديد.', ephemeral: true });

                const chatCh = guild.channels.cache.get(data.chatId);
                const voiceCh = guild.channels.cache.get(data.voiceId);
                const lbCh = guild.channels.cache.get(data.lbId);

                if (chatCh) await chatCh.setName(`${newName}・chat`);
                if (voiceCh) await voiceCh.setName(newName);
                if (lbCh) await lbCh.setName(`leaderbored ${newName}`);

                db.groups[newName] = data;
                delete db.groups[oldName];
                saveDB(db);
                await syncGroupLeaderboardChannel(guild, db, newName);

                return interaction.reply({ content: `تم تغيير اسم القروب من ${oldName} إلى ${newName}.`, ephemeral: true });
            }

            if (interaction.customId.startsWith('modal_join_')) {
                const groupName = interaction.customId.replace('modal_join_', '');
                const group = db.groups[groupName];

                if (!group) return interaction.reply({ content: 'القروب غير موجود.', ephemeral: true });

                const name = interaction.fields.getTextInputValue('inp_name');
                const age = interaction.fields.getTextInputValue('inp_age');
                const reason = interaction.fields.getTextInputValue('inp_reason');
                const mic = interaction.fields.getTextInputValue('inp_mic');
                const source = interaction.fields.getTextInputValue('inp_source');

                const embed = new EmbedBuilder()
                    .setColor('#18181b')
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

                return interaction.reply({ content: `تم إرسال طلب انضمامك إلى قروب ${groupName} بنجاح، سيتم الرد عليك قريبا.`, ephemeral: true });
            }
        }
    } catch (err) {
        console.error('Interaction handling error:', err);
        if (interaction && !interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: 'حدث خطأ أثناء تنفيذ الطلب، حاول مرة أخرى.', ephemeral: true }).catch(() => {});
        }
    }
});

client.login(CONFIG.TOKEN);
