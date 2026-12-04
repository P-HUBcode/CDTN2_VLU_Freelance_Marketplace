import { createClient } from '@supabase/supabase-js';

export default async function handler(req, res) {
  if (req.method !== 'DELETE') {
    return res.status(405).json({ success: false, message: 'Phương thức không được hỗ trợ.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return res.status(503).json({ success: false, message: 'Máy chủ chưa cấu hình quyền xóa tài khoản.' });
  }

  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập lại.' });
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  try {
    const { data: authData, error: authError } = await userClient.auth.getUser(token);
    if (authError || !authData.user) {
      return res.status(401).json({ success: false, message: 'Phiên đăng nhập đã hết hạn.' });
    }

    const { data: adminProfile, error: adminError } = await adminClient
      .from('profiles').select('role').eq('id', authData.user.id).single();
    if (adminError || adminProfile?.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền xóa tài khoản.' });
    }

    const userId = req.query.userId;
    const confirmEmail = String(req.body?.confirmEmail || '').trim().toLowerCase();
    if (!userId || !confirmEmail || userId === authData.user.id) {
      return res.status(400).json({ success: false, message: 'Thông tin xác nhận không hợp lệ.' });
    }

    const { data: target, error: targetError } = await adminClient
      .from('profiles').select('email, role').eq('id', userId).single();
    if (targetError || !target) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
    }
    if (target.email?.trim().toLowerCase() !== confirmEmail) {
      return res.status(400).json({ success: false, message: 'Email xác nhận không khớp.' });
    }

    if (target.role === 'admin') {
      const { count, error: countError } = await adminClient
        .from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin');
      if (countError || count <= 1) {
        return res.status(400).json({ success: false, message: 'Không thể xóa quản trị viên cuối cùng.' });
      }
    }

    for (const [table, column] of [
      ['conversations', 'student_id'],
      ['conversations', 'employer_id'],
      ['messages', 'sender_id'],
      ['messages', 'receiver_id']
    ]) {
      const { count, error } = await adminClient
        .from(table).select('id', { count: 'exact', head: true }).eq(column, userId);
      if (error && error.code !== '42P01') throw error;
      if (count > 0) {
        return res.status(409).json({
          success: false,
          message: 'Tài khoản có tin nhắn hoặc hội thoại dùng chung. Chưa thể xóa an toàn khi còn dữ liệu của người khác.'
        });
      }
    }

    const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
    if (deleteError) throw deleteError;

    return res.status(200).json({ success: true, message: `Đã xóa tài khoản ${confirmEmail}.` });
  } catch (error) {
    console.error('Xóa tài khoản thất bại:', error);
    return res.status(500).json({ success: false, message: 'Không thể xóa tài khoản. Vui lòng kiểm tra dữ liệu liên kết và thử lại.' });
  }
}
