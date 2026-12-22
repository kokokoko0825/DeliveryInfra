import { memo } from 'react';
import { CommentPanel, useAdminModeration } from '@/features/viewer/CommentPanel';

// スイッチング操作でコメント一覧を再描画しない。
export const SwitcherComments = memo(function SwitcherComments() {
  return <CommentPanel className="h-[28rem]" moderation={useAdminModeration()} />;
});
