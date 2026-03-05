/**
 * 打卡功能演示 - Attendance Check-in Demo
 *
 * 演示教练如何为学生打卡（记录考勤）
 */

type AttendanceStatus = 'attended' | 'late' | 'excused' | 'absent';

// 模拟打卡数据
const mockAttendanceRecords = [
  {
    studentId: 'student_001',
    studentName: '林俊杰',
    parentId: 'parent_001',
    status: 'attended' as AttendanceStatus,
    notes: '表现优秀',
  },
  {
    studentId: 'student_002',
    studentName: 'Nur Aisyah',
    parentId: 'parent_002',
    status: 'late' as AttendanceStatus,
    notes: '迟到10分钟',
  },
  {
    studentId: 'student_003',
    studentName: 'Arjun Kumar',
    parentId: 'parent_003',
    status: 'excused' as AttendanceStatus,
    reason: '生病请假',
    notes: '医生证明已提交',
  },
  {
    studentId: 'student_004',
    studentName: 'Siti Zulaikha',
    parentId: 'parent_004',
    status: 'absent' as AttendanceStatus,
    notes: '未到场，未请假',
  },
];

/**
 * 打卡流程演示
 */
function demonstrateAttendance() {
  console.log('═'.repeat(60));
  console.log('🏸 SportFlow 打卡系统演示');
  console.log('═'.repeat(60));
  console.log();

  const sessionInfo = {
    sessionId: 'session_20240115_1000',
    sessionTitle: '羽毛球初级班 - 周一上午',
    sessionDate: new Date('2024-01-15T10:00:00'),
    coachId: 'coach_001',
    coachName: 'Hafiz 教练',
    creditsRequired: 1,
  };

  console.log(`📅 课程: ${sessionInfo.sessionTitle}`);
  console.log(`👨‍🏫 教练: ${sessionInfo.coachName}`);
  console.log(`📍 时间: ${sessionInfo.sessionDate.toLocaleString('zh-CN')}`);
  console.log(`💳 所需积分: ${sessionInfo.creditsRequired}`);
  console.log();
  console.log('─'.repeat(60));
  console.log('开始打卡...');
  console.log('─'.repeat(60));
  console.log();

  let totalCreditsDeducted = 0;
  let vouchersIssued = 0;

  mockAttendanceRecords.forEach((record, index) => {
    console.log(`[${index + 1}] ${record.studentName} (${record.studentId})`);

    const statusEmoji: Record<AttendanceStatus, string> = {
      attended: '✅ 出席',
      late: '⏰ 迟到',
      excused: '📝 请假',
      absent: '❌ 缺席',
    };

    console.log(`    状态: ${statusEmoji[record.status]}`);

    if (record.notes) {
      console.log(`    备注: ${record.notes}`);
    }

    if (record.status === 'excused') {
      console.log(`    请假原因: ${(record as any).reason}`);
      console.log(`    🎫 已生成补课券 (有效期30天)`);
      vouchersIssued++;
    } else {
      console.log(`    💳 扣除积分: ${sessionInfo.creditsRequired}`);
      totalCreditsDeducted += sessionInfo.creditsRequired;
    }

    console.log();
  });

  console.log('─'.repeat(60));
  console.log('打卡完成统计');
  console.log('─'.repeat(60));
  console.log(`✅ 出席: ${mockAttendanceRecords.filter(r => r.status === 'attended').length} 人`);
  console.log(`⏰ 迟到: ${mockAttendanceRecords.filter(r => r.status === 'late').length} 人`);
  console.log(`📝 请假: ${mockAttendanceRecords.filter(r => r.status === 'excused').length} 人`);
  console.log(`❌ 缺席: ${mockAttendanceRecords.filter(r => r.status === 'absent').length} 人`);
  console.log();
  console.log(`💳 总扣除积分: ${totalCreditsDeducted}`);
  console.log(`🎫 生成补课券: ${vouchersIssued} 张`);
  console.log('═'.repeat(60));
}

// 运行演示
demonstrateAttendance();
