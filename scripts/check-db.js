const { databaseFromEnv } = require('../lib/supabase');

(async () => {
  try {
    const db = databaseFromEnv();
    await db.checkSchema();
    console.log('OK: Supabase đã kết nối và có đủ 3 bảng (users, games, game_players).');
  } catch (error) {
    console.error('Không thể kiểm tra Supabase:', error.message);
    console.error('Kiểm tra .env và schema.sql, không chia sẻ secret key.');
    process.exitCode = 1;
  }
})();
