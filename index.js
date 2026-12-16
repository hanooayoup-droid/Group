const {
    Client, GatewayIntentBits, Partials, EmbedBuilder, ActionRowBuilder,
    ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
    PermissionsBitField, ChannelType, StringSelectMenuBuilder
} = require('discord.js');
const fs = require('fs');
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
    CAT_CHAT_NAME: 'group',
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
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}
function saveDB(data) {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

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

client.once('clientReady', () => {
    console.log(`✅ Logged in as ${client.user.tag} (Prefix mode: ! for Admin, + for Group Leader)`);
});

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

function resolveUser(message, arg) {
    if (!arg) return null;
    const mentionMatch = arg.match(/^<@!?(\d+)>$/);
    const userId = mentionMatch ? mentionMatch[1] : arg.replace(/\D/g, '');
    if (!userId) return null;
    return message.guild.members.cache.get(userId)?.user || null;
}

function resolveChannel(message, arg) {
    if (!arg) return null;
    const mentionMatch = arg.match(/^<#(\d+)>$/);
    const chId = mentionMatch ? mentionMatch[1] : arg.replace(/\D/g, '');
    return message.guild.channels.cache.get(chId) || null;
}

// ================= استقبال أوامر الرسائل (! و +) =================
client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;

    const content = message.content.trim();
    const db = loadDB();
    const guild = message.guild;

    // ---------------- 1. أوامر الأدمنستريتر بالبادئة (!) ----------------
    if (content.startsWith(CONFIG.ADMIN_PREFIX)) {
        const withoutPrefix = content.slice(CONFIG.ADMIN_PREFIX.length).trim();
        const [cmdRaw, ...args] = withoutPrefix.split(/\s+/);
        const cmd = (cmdRaw || '').toLowerCase();

        const adminCommands = [
            'creategroup',
            'حذف-قروب',
            'حذف_قروب',
            'لوحة-قروب',
            'لوحة_قروب',
            'تسجيل-قروب-قديم',
            'تسجيل_قروب_قديم'
        ];
        if (!adminCommands.includes(cmd)) return;

        if (!isAdmin(message.member)) {
            return message.reply('هذا الأمر مخصص لرتبة dev و right hand والأدمنستريتر فقط.');
        }

        // !creategroup <name> <@leader> [@deputy]
        if (cmd === 'creategroup') {
            const groupName = args[0];
            const leader = await resolveUser(message, args[1]) || await guild.members.fetch((args[1] || '').replace(/\D/g, '')).then(m => m.user).catch(() => null);
            const deputy = args[2]
                ? (await resolveUser(message, args[2]) || await guild.members.fetch(args[2].replace(/\D/g, '')).then(m => m.user).catch(() => null))
                : null;

            if (!groupName || !leader) {
                return message.reply('الاستخدام الصحيح: `!creategroup اسم_القروب @المدير [@النائب]`');
            }

            if (db.groups[groupName]) {
                return message.reply('يوجد قروب بهذا الاسم بالفعل.');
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
                stats: {}
            };
            saveDB(db);

            return message.reply(`تم إنشاء قروب **${groupName}** بنجاح وتعيين <@${leader.id}> مديراً له.`);
        }

        // !حذف-قروب <name>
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

        // !تسجيل-قروب-قديم <name> <@leader> <#chat> <#voice> <#leaderboard>
        if (cmd === 'تسجيل-قروب-قديم' || cmd === 'تسجيل_قروب_قديم') {
            const name = args[0];
            const leader = await resolveUser(message, args[1]) || await guild.members.fetch((args[1] || '').replace(/\D/g, '')).then(m => m.user).catch(() => null);
            const chat = resolveChannel(message, args[2]);
            const voice = resolveChannel(message, args[3]);
            const lb = resolveChannel(message, args[4]);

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
                stats: {}
            };
            saveDB(db);

            return message.reply(`تم ربط القروب القديم **${name}** بنظام البوت بنجاح.`);
        }

        // !لوحة-قروب
        if (cmd === 'لوحة-قروب' || cmd === 'لوحة_قروب') {
            const embed = new EmbedBuilder()
                .setColor('#1a1a1a')
                .setTitle('نظام القروبات')
                .setDescription(
                    'مرحباً بك في بوابة القروبات الخاصة بالسيرفر.\n\n' +
                    '**طلب انضمام:** للتقديم على أحد القروبات المتاحة.\n' +
                    '**القروبات:** لاستعراض قائمة القروبات الحالية في السيرفر.\n' +
                    '**انشاء قروب:** لفتح تذكرة طلب إنشاء قروب جديد مع الإدارة.'
                );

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

            await message.channel.send({ embeds: [embed], components: [row] });
            return;
        }
    }

    // ---------------- 2. أوامر مدير القروب والنائب بالبادئة (+) ----------------
    if (content.startsWith(CONFIG.GROUP_PREFIX)) {
        const withoutPrefix = content.slice(CONFIG.GROUP_PREFIX.length).trim();
        const [cmdRaw, ...args] = withoutPrefix.split(/\s+/);
        const cmd = (cmdRaw || '').toLowerCase();

        // +استدعاء-اداري <السبب> (متاح للمدير والنائب)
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

        // باقي أوامر القروب لمدير القروب فقط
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

        // +تغيير-اسم-القروب <الاسم الجديد>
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

            return message.reply(`تم تغيير اسم القروب من **${oldName}** إلى **${newName}**.`);
        }

        // +اضافة-عضو-للقروب <@member>
        if (cmd === 'اضافة-عضو-للقروب' || cmd === 'اضافة_عضو_للقروب') {
            const target = await resolveUser(message, args[0]) || await guild.members.fetch((args[0] || '').replace(/\D/g, '')).then(m => m.user).catch(() => null);
            if (!target) return message.reply('الاستخدام الصحيح: `+اضافة-عضو-للقروب @العضو`');

            if (data.members.includes(target.id)) {
                return message.reply('هذا العضو موجود في القروب بالفعل.');
            }

            data.members.push(target.id);
            saveDB(db);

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

        // +طرد-عضو <@member>
        if (cmd === 'طرد-عضو' || cmd === 'طرد_عضو') {
            const target = await resolveUser(message, args[0]) || await guild.members.fetch((args[0] || '').replace(/\D/g, '')).then(m => m.user).catch(() => null);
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

        // +سجن <@member> [السبب]
        if (cmd === 'سجن') {
            const target = await resolveUser(message, args[0]) || await guild.members.fetch((args[0] || '').replace(/\D/g, '')).then(m => m.user).catch(() => null);
            if (!target) return message.reply('الاستخدام الصحيح: `+سجن @العضو [السبب]`');

            const reason = args.slice(1).join(' ').trim();
            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);

            if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false });
            if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Speak: false });

            return message.reply(`تم سجن <@${target.id}> داخل القروب (منع الكتابة والتحدث)${reason ? ` — السبب: ${reason}` : ''}.`);
        }

        // +تايم-اوت <@member> <minutes>
        if (cmd === 'تايم-اوت' || cmd === 'تايم_اوت') {
            const target = await resolveUser(message, args[0]) || await guild.members.fetch((args[0] || '').replace(/\D/g, '')).then(m => m.user).catch(() => null);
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

        // +صلاحية-لعضو <@member>
        if (cmd === 'صلاحية-لعضو' || cmd === 'صلاحية_لعضو') {
            const target = await resolveUser(message, args[0]) || await guild.members.fetch((args[0] || '').replace(/\D/g, '')).then(m => m.user).catch(() => null);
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

        // +قفل-الدردشة / +فتح-الدردشة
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

        // +تحديد-نائب-قروب <@deputy>
        if (cmd === 'تحديد-نائب-قروب' || cmd === 'تحديد_نائب_قروب') {
            const deputy = await resolveUser(message, args[0]) || await guild.members.fetch((args[0] || '').replace(/\D/g, '')).then(m => m.user).catch(() => null);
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

// ================= التعامل مع الأزرار والنماذج =================
client.on('interactionCreate', async interaction => {
    const db = loadDB();
    const guild = interaction.guild;

    if (interaction.isButton()) {
        const { customId } = interaction;

        if (customId === 'btn_list_groups') {
            const groupNames = Object.keys(db.groups);
            if (groupNames.length === 0) {
                return interaction.reply({ content: 'لا توجد قروبات مسجلة حالياً.', ephemeral: true });
            }

            const listText = groupNames.map((gName, index) => {
                const g = db.groups[gName];
                return `**${index + 1}. ${gName}**\nالمدير: <@${g.leaderId}> | عدد الأعضاء: ${g.members.length}`;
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
