-- Loại thông báo cho Cơm nhân viên (giá trị enum mới phải commit trước khi dùng ở migration sau)
alter type public.notification_kind add value if not exists 'meal_reminder';
alter type public.notification_kind add value if not exists 'meal_summary';
