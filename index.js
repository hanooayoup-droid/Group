const {
    Client, GatewayIntentBits, Partials, EmbedBuilder, ActionRowBuilder,
    ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
    PermissionsBitField, ChannelType, REST, Routes, SlashCommandBuilder,
    StringSelectMenuBuilder
} = require('discord.js');
const fs = require('fs');
require('dotenv').config();

// ================= إعدادات السيرفر (عدّل الآيديهات هنا) =================
const CONFIG = {
    TOKEN: process.env.TOKEN, // ضعه في Variables في Railway
    CLIENT_ID: process.env.CLIENT_ID, // ID البوت في Railway
    GUILD_ID: process.env.GUILD_ID, // ID السيرفر في Railway

    // أسماء الكاتيجوري (البوت سيبحث عنها بالاسم أو تقدر تحط الـ ID مباشرة)
    CAT_VOICE_NAME: 'ship groups',
    CAT_CHAT_NAME: 'group',
    CAT_LEADERBOARD_NAME: 'leaderbored group', // تأكد من مطابقة الاسم أو حط الـ ID
    CAT_TICKETS_NAME: 'tickets', // كاتيجوري فتح تذاكر إنشاء القروبات

    // آيديهات الرتب الإدارية
    ROLE_ADMINISTRATION: 'ID_رتبة_Administration', // التحكم الكامل في البوت
    ROLE_HIGH_STAFF: 'ID_رتبة_High_Staff',         // استلام تذاكر إنشاء القروب
    ROLE_MANAGEMENT: 'ID_رتبة_Management',         // استلام تذاكر إنشاء القروب

    // رومات اللوق والأخبار
    CH_GROUP_NEWS: 'ID_روم_اخبار_القروبات',
    CH_LEADERBOARD_LOGS: 'ID_روم_ليدربورد_الأساسي' // لمتابعة التفاعل
};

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

// ================= تعريف أوامر السلاش كوماند (معربة بالكامل) =================
const commands = [
    // 1. أوامر الإدارة العليا (Administration)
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
        .setDescription('ربط قروب موجود مسبقاً (مثل ناس لزيزة) بنظام البوت')
        .addStringOption(opt => opt.setName('name').setDescription('اسم القروب').setRequired(true))
        .addUserOption(opt => opt.setName('leader').setDescription('مدير القروب').setRequired(true))
        .addChannelOption(opt => opt.setName('chat').setDescription('روم الشات الحالي').setRequired(true))
        .addChannelOption(opt => opt.setName('voice').setDescription('روم الفويس الحالي').setRequired(true))
        .addChannelOption(opt => opt.setName('leaderboard').setDescription('روم الليدربورد الحالي').setRequired(true)),

    // 2. أوامر مدراء القروبات والنواب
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

// تسجيل الأوامر تلقائياً عند تشغيل البوت
client.once('ready', async () => {
    console.log(`✅ Logged in as ${client.user.tag}`);
    const rest = new REST({ version: '10' }).setToken(CONFIG.TOKEN);
    try {
        await rest.put(Routes.applicationGuildCommands(CONFIG.CLIENT_ID, CONFIG.GUILD_ID), { body: commands });
        console.log('✅ Slash commands registered successfully.');
    } catch (error) {
        console.error('Error registering commands:', error);
    }
});

// ================= دوال مساعدة للبحث عن قروب المستخدم =================
function getUserGroup(db, userId, role = 'any') {
    for (const [gName, gData] of Object.entries(db.groups)) {
        if (role === 'leader' && gData.leaderId === userId) return { name: gName, data: gData };
        if (role === 'staff' && (gData.leaderId === userId || gData.deputyId === userId)) return { name: gName, data: gData };
        if (role === 'any' && (gData.leaderId === userId || gData.deputyId === userId || gData.members.includes(userId))) return { name: gName, data: gData };
    }
    return null;
}

function isAdmin(member) {
    return member.roles.cache.has(CONFIG.ROLE_ADMINISTRATION) || member.permissions.has(PermissionsBitField.Flags.Administrator);
}

// ================= التعامل مع التفاعلات (أوامر، أزرار، نماذج) =================
client.on('interactionCreate', async interaction => {
    const db = loadDB();
    const guild = interaction.guild;

    // ---------------- 1. أوامر السلاش ----------------
    if (interaction.isChatInputCommand()) {
        const { commandName } = interaction;

        // --- أمر /creategroup (للـ Administration فقط) ---
        if (commandName === 'creategroup') {
            if (!isAdmin(interaction.member)) {
                return interaction.reply({ content: 'هذا الأمر مخصص لرتبة Administration فقط.', ephemeral: true });
            }

            await interaction.deferReply({ ephemeral: true });
            const groupName = interaction.options.getString('name');
            const leader = interaction.options.getUser('leader');
            const deputy = interaction.options.getUser('deputy');

            if (db.groups[groupName]) {
                return interaction.editReply('يوجد قروب بهذا الاسم بالفعل.');
            }

            // البحث عن الكاتيجوري
            const catVoice = guild.channels.cache.find(c => c.name.toLowerCase().includes(CONFIG.CAT_VOICE_NAME.toLowerCase()) && c.type === ChannelType.GuildCategory);
            const catChat = guild.channels.cache.find(c => c.name.toLowerCase() === CONFIG.CAT_CHAT_NAME.toLowerCase() && c.type === ChannelType.GuildCategory);
            const catLb = guild.channels.cache.find(c => c.name.toLowerCase().includes('leader') && c.name.toLowerCase().includes('group') && c.type === ChannelType.GuildCategory);

            // إعداد الصلاحيات الأساسية (مخفي عن الجميع)
            const baseOverwrites = [
                { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
                { id: CONFIG.ROLE_ADMINISTRATION, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ManageChannels] },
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

            // إنشاء الرومات الثلاثة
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

            // حفظ في قاعدة البيانات
            db.groups[groupName] = {
                leaderId: leader.id,
                deputyId: deputy ? deputy.id : null,
                members: [leader.id, ...(deputy ? [deputy.id] : [])],
                chatId: chatChannel.id,
                voiceId: voiceChannel.id,
                lbId: lbChannel.id,
                stats: {} // لحفظ نقاط التفاعل
            };
            saveDB(db);

            await interaction.editReply(`تم إنشاء قروب **${groupName}** بنجاح وتعيين <@${leader.id}> مديراً له.`);
        }

        // --- أمر /تسجيل-قروب-قديم (لربط ناس لزيزة وغيرها) ---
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
                stats: {}
            };
            saveDB(db);
            return interaction.reply({ content: `تم ربط القروب القديم **${name}** بنظام البوت بنجاح.`, ephemeral: true });
        }

        // --- أمر /حذف-قروب ---
        if (commandName === 'حذف-قروب') {
            if (!isAdmin(interaction.member)) return interaction.reply({ content: 'هذا الأمر لرتبة Administration فقط.', ephemeral: true });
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

        // --- أمر /لوحة-قروب (بدون ايموجي وأزرار سوداء Secondary) ---
        if (commandName === 'لوحة-قروب') {
            if (!isAdmin(interaction.member)) return interaction.reply({ content: 'هذا الأمر لرتبة Administration فقط.', ephemeral: true });

            const embed = new EmbedBuilder()
                .setColor('#1a1a1a')
                .setTitle('نظام القروبات - Sudanship')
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
                    .setStyle(ButtonStyle.Secondary), // اللون الأسود/الرمادي الداكن في ديسكورد
                new ButtonBuilder()
                    .setCustomId('btn_list_groups')
                    .setLabel('القروبات')
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId('btn_create_group_ticket')
                    .setLabel('انشاء قروب')
                    .setStyle(ButtonStyle.Secondary)
            );

            await interaction.channel.send({ embeds: [embed], components: [row] });
            return interaction.reply({ content: 'تم إرسال لوحة القروبات بنجاح.', ephemeral: true });
        }

        // ================= أوامر مدير القروب والنائب =================
        if (commandName === 'تغيير-اسم-القروب') {
            const userGroup = getUserGroup(db, interaction.user.id, 'leader');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });

            const newName = interaction.options.getString('new_name');
            const { name: oldName, data } = userGroup;

            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);
            const lbCh = guild.channels.cache.get(data.lbId);

            if (chatCh) await chatCh.setName(`${newName}・chat`);
            if (voiceCh) await voiceCh.setName(newName);
            if (lbCh) await lbCh.setName(`leaderboard-group-${newName}`);

            db.groups[newName] = data;
            delete db.groups[oldName];
            saveDB(db);

            return interaction.reply({ content: `تم تغيير اسم القروب من **${oldName}** إلى **${newName}**.`, ephemeral: true });
        }

        if (commandName === 'اضافة-عضو-للقروب') {
            const userGroup = getUserGroup(db, interaction.user.id, 'leader');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });

            const target = interaction.options.getUser('member');
            const { name, data } = userGroup;

            if (data.members.includes(target.id)) {
                return interaction.reply({ content: 'هذا العضو موجود في القروب بالفعل.', ephemeral: true });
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
            return interaction.reply({ content: `تمت إضافة <@${target.id}> إلى قروب **${name}** بنجاح.` });
        }

        if (commandName === 'طرد-عضو') {
            const userGroup = getUserGroup(db, interaction.user.id, 'leader');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });

            const target = interaction.options.getUser('member');
            const { name, data } = userGroup;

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

            return interaction.reply({ content: `تم طرد <@${target.id}> من قروب **${name}** وإخفاء الرومات عنه.` });
        }

        if (commandName === 'سجن') {
            const userGroup = getUserGroup(db, interaction.user.id, 'leader');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });

            const target = interaction.options.getUser('member');
            const { data } = userGroup;

            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);

            if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false });
            if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Speak: false });

            return interaction.reply({ content: `تم سجن <@${target.id}> داخل القروب (منع الكتابة والتحدث).` });
        }

        if (commandName === 'تايم-اوت') {
            const userGroup = getUserGroup(db, interaction.user.id, 'leader');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });

            const target = interaction.options.getUser('member');
            const minutes = interaction.options.getInteger('minutes');
            const { data } = userGroup;

            const chatCh = guild.channels.cache.get(data.chatId);
            const voiceCh = guild.channels.cache.get(data.voiceId);

            if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: false });
            if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Connect: false, Speak: false });

            // فك التايم اوت تلقائياً بعد انتهاء المدة
            setTimeout(async () => {
                if (chatCh) await chatCh.permissionOverwrites.edit(target.id, { SendMessages: true }).catch(() => {});
                if (voiceCh) await voiceCh.permissionOverwrites.edit(target.id, { Connect: true, Speak: true }).catch(() => {});
            }, minutes * 60 * 1000);

            return interaction.reply({ content: `تم إعطاء <@${target.id}> تايم اوت داخل القروب لمدة **${minutes}** دقيقة.` });
        }

        if (commandName === 'صلاحية-لعضو') {
            const userGroup = getUserGroup(db, interaction.user.id, 'leader');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });

            const target = interaction.options.getUser('member');
            const { data } = userGroup;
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
            const userGroup = getUserGroup(db, interaction.user.id, 'leader');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });

            const isLock = commandName === 'قفل-الدردشة';
            const { data } = userGroup;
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
            const userGroup = getUserGroup(db, interaction.user.id, 'leader');
            if (!userGroup) return interaction.reply({ content: 'هذا الأمر متاح لمدير القروب فقط.', ephemeral: true });

            const deputy = interaction.options.getUser('deputy');
            const { name, data } = userGroup;

            data.deputyId = deputy.id;
            if (!data.members.includes(deputy.id)) data.members.push(deputy.id);
            saveDB(db);

            // إعطاء النائب صلاحيات الميوت والديفن والديسكونكت في الفويس فقط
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

            return interaction.reply({ content: `تم تعيين <@${deputy.id}> نائباً لمدير قروب **${name}**.` });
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
    }

    // ---------------- 2. التعامل مع الأزرار ----------------
    if (interaction.isButton()) {
        const { customId } = interaction;

        // --- زر: القروبات ---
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

        // --- زر: طلب انضمام (يفتح قائمة اختيار القروب أولاً ثم الفورم) ---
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

        // --- أزرار قبول أو رفض طلب الانضمام (للمدير والنائب فقط) ---
        if (customId.startsWith('accept_req_') || customId.startsWith('reject_req_')) {
            const parts = customId.split('_');
            const action = parts[0]; // accept أو reject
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

                // فتح الرومات للعضو الجديد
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

                // محاولة إرسال رسالة في الخاص، وإذا مغلق يمنشنه في القروب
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

        // --- زر: انشاء قروب (نظام التذاكر للإدارة) ---
        if (customId === 'btn_create_group_ticket') {
            const catTickets = guild.channels.cache.find(c => c.name.toLowerCase().includes('ticket') && c.type === ChannelType.GuildCategory);

            const ticketChannel = await guild.channels.create({
                name: `group-req-${interaction.user.username}`,
                type: ChannelType.GuildText,
                parent: catTickets ? catTickets.id : null,
                permissionOverwrites: [
                    { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
                    { id: interaction.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
                    { id: CONFIG.ROLE_HIGH_STAFF, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
                    { id: CONFIG.ROLE_MANAGEMENT, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
                    { id: CONFIG.ROLE_ADMINISTRATION, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] }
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

        // --- أزرار التحكم بالتذكرة (استلام، اغلاق الصفحة، حذف) ---
        if (customId.startsWith('ticket_claim_')) {
            const isStaff = interaction.member.roles.cache.has(CONFIG.ROLE_HIGH_STAFF) ||
                            interaction.member.roles.cache.has(CONFIG.ROLE_MANAGEMENT) ||
                            isAdmin(interaction.member);
            if (!isStaff) return interaction.reply({ content: 'هذا الزر للإدارة فقط.', ephemeral: true });

            await interaction.reply({ content: `تم استلام التذكرة بواسطة الإداري <@${interaction.user.id}>.` });
        }

        if (customId.startsWith('ticket_close_')) {
            const openerId = customId.split('_')[2];
            // إخفاء الشات من العضو وإبقائه ظاهر للإدارة فقط
            await interaction.channel.permissionOverwrites.edit(openerId, { ViewChannel: false });
            await interaction.reply({ content: 'تم إغلاق الصفحة وإخفاء التذكرة عن العضو (ظاهرة للإدارة فقط).' });
        }

        if (customId === 'ticket_delete') {
            await interaction.reply({ content: 'جاري حذف التذكرة خلال 3 ثوانٍ...' });
            setTimeout(() => interaction.channel.delete().catch(() => {}), 3000);
        }
    }

    // ---------------- 3. القائمة المنسدلة وفتح نموذج الانضمام (Modal) ----------------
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

    // ---------------- 4. استلام بيانات الفورم وإرسالها لشات القروب ----------------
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
