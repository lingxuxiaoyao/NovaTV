/* eslint-disable no-console */
'use client';

import { useEffect, useMemo, useState } from 'react';

import type { PlayRecord } from '@/lib/db.client';
import {
  clearAllPlayRecords,
  deletePlayRecord,
  getAllPlayRecords,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import { normalizeSaveTime } from '@/lib/utils';

import ScrollableRow from '@/components/ScrollableRow';
import VideoCard from '@/components/VideoCard';

interface ContinueWatchingProps {
  className?: string;
}

// 带 key 的播放记录
type RecordWithKey = PlayRecord & { key: string };

// 网盘聚合成员：同一部剧下的某一集
interface PanMember {
  key: string;
  record: RecordWithKey;
  episode: number;
  saveTime: number;
}

// 聚合后的展示项：单条 or 合并成一张卡的整部剧
type DisplayItem =
  | { kind: 'single'; record: RecordWithKey; saveTime: number }
  | {
      kind: 'group';
      groupKey: string;
      title: string;
      representative: PanMember;
      members: PanMember[];
    };

// 纯「分类」文件夹：仅作目录结构噪音，不能当作剧名
const CATEGORY_DIRS = new Set([
  '动漫',
  '动画',
  '电视剧',
  '电影',
  '综艺',
  '纪录片',
  '番剧',
  '美剧',
  '日剧',
  '韩剧',
  '国产剧',
  '港剧',
  '泰剧',
  '短剧',
  '连续剧',
  '剧集',
  '视频资源',
  '电影资源',
  '来自：分享',
  '影视',
  '资源',
  // 语言/字幕/题材等通用分类夹
  '国语',
  '粤语',
  '英语',
  '日语',
  '韩语',
  '中字',
  '中文字幕',
  '无字',
  '合集',
  '完结',
  '更新中',
  '奇幻',
  '古装',
  '武侠',
  '都市',
  '悬疑',
  '动作',
  '喜剧',
  '爱情',
  '科幻',
  '恐怖',
  '战争',
  '剧情',
]);

// 季/集结构文件夹：只看【开头】是否为季标记，避免误伤名字里含「第X季」的真实剧名
const SEASON_START_RE =
  /^【?\s*(第\s*[一二三四五六七八九十百\d]+\s*季|S\d{1,2}季?|Season\s*\d+|第\s*\d+\s*-\s*\d+\s*集)/i;

// 画质/编码/来源类通用文件夹（如 4K、1080P、蓝光、WEB-DL、H265 等），
// 这些也不能当作剧名，否则不同剧若都放在各自的「4K」目录下会被误合并
const QUALITY_DIR_RE =
  /^(4k|8k|2k|1080p?|720p?|2160p?|480p?|uhd|hd|fhd|sd|blu-?ray|bd|web-?dl|web-?rip|hdtv|remux|h\.?26[45]|hevc|avc|x26[45]|hdr|dolby|dv|atmos)$/i;

// 从 key 中解析 source 和 id (使用 indexOf 切分首个加号，安全处理文件名中含 + 的路径)
function parseKey(key: string) {
  const firstPlus = key.indexOf('+');
  if (firstPlus === -1) {
    return { source: key, id: '' };
  }
  return { source: key.slice(0, firstPlus), id: key.slice(firstPlus + 1) };
}

function splitPath(id: string): string[] {
  return id.split(/[\\/]+/).filter(Boolean);
}

function isStructuralDir(name: string): boolean {
  return (
    !name ||
    CATEGORY_DIRS.has(name) ||
    SEASON_START_RE.test(name) ||
    QUALITY_DIR_RE.test(name)
  );
}

/**
 * 从文件所在目录向上，跳过分类/季/画质等结构文件夹，定位到「剧名文件夹」。
 * 返回剧名与该文件夹在路径中的层级 index：
 * - title 用于卡片展示；
 * - key 使用「剧名文件夹的完整路径前缀」，确保不同剧即便同名也不会被误合并，
 *   同时同一部剧的不同季（剧名文件夹一致、季子目录不同）仍能聚合。
 */
function deriveSeriesKey(
  dirs: string[]
): { title: string; key: string } | null {
  for (let i = dirs.length - 1; i >= 0; i--) {
    if (!isStructuralDir(dirs[i])) {
      return {
        title: dirs[i],
        key: dirs.slice(0, i + 1).join('/'),
      };
    }
  }
  return null;
}

// 从文件名/标题解析集号：第N集 / SxxExx / EPxx
function parseEpisode(str: string): number | null {
  if (!str) return null;
  let m = str.match(/第\s*(\d{1,4})\s*[集话話]/);
  if (m) return parseInt(m[1], 10);
  m = str.match(/\b[Ss]\d{1,2}\s*[Ee](\d{1,4})\b/);
  if (m) return parseInt(m[1], 10);
  m = str.match(/\b[Ee][Pp]?\s*(\d{1,3})\b/);
  if (m) return parseInt(m[1], 10);
  return null;
}

/**
 * 将播放记录转换为展示项：
 * - 网盘记录若「同一部剧」有多集，则合并为一张卡（取最新观看的一集作为代表卡）；
 * - 否则按普通单条展示，行为保持不变（不改变原有标题与顺序）。
 * 说明：分组靠「推导出的剧名」，单集不合并，避免改变单条记录的既有表现。
 */
function buildDisplayItems(records: RecordWithKey[]): DisplayItem[] {
  const panGroups = new Map<string, { title: string; members: PanMember[] }>();
  const items: DisplayItem[] = [];

  for (const record of records) {
    const { source, id } = parseKey(record.key);
    if (source === 'pan' && id) {
      const segs = splitPath(id);
      const dirs = segs.slice(0, -1);
      const fileName = segs[segs.length - 1] || '';
      const episode =
        parseEpisode(fileName) ?? parseEpisode(record.title || '');
      const series = episode != null ? deriveSeriesKey(dirs) : null;
      if (episode != null && series) {
        const member: PanMember = {
          key: record.key,
          record,
          episode,
          saveTime: normalizeSaveTime(record.save_time),
        };
        const group = panGroups.get(series.key);
        if (group) {
          group.members.push(member);
        } else {
          panGroups.set(series.key, { title: series.title, members: [member] });
        }
        continue;
      }
    }
    // 非网盘 / 无法解析集号 / 无剧名 → 原样单条展示
    items.push({
      kind: 'single',
      record,
      saveTime: normalizeSaveTime(record.save_time),
    });
  }

  panGroups.forEach((group, groupKey) => {
    const { title, members } = group;
    if (members.length < 2) {
      // 只有一集时不合并，保持原有单条展示
      const only = members[0];
      items.push({
        kind: 'single',
        record: only.record,
        saveTime: only.saveTime,
      });
      return;
    }
    members.sort((a, b) => b.saveTime - a.saveTime);
    items.push({
      kind: 'group',
      groupKey,
      title,
      representative: members[0],
      members,
    });
  });

  // 按最近观看时间降序（分组取代表卡时间）
  items.sort((a, b) => {
    const sa = a.kind === 'group' ? a.representative.saveTime : a.saveTime;
    const sb = b.kind === 'group' ? b.representative.saveTime : b.saveTime;
    return sb - sa;
  });

  return items;
}

export default function ContinueWatching({ className }: ContinueWatchingProps) {
  const [playRecords, setPlayRecords] = useState<RecordWithKey[]>([]);
  const [loading, setLoading] = useState(true);

  // 处理播放记录数据更新的函数
  const updatePlayRecords = (allRecords: Record<string, PlayRecord>) => {
    // 将记录转换为数组，排序与分组统一在 buildDisplayItems 内处理
    const recordsArray = Object.entries(allRecords).map(([key, record]) => ({
      ...record,
      key,
    }));
    setPlayRecords(recordsArray);
  };

  useEffect(() => {
    const fetchPlayRecords = async () => {
      try {
        setLoading(true);

        // 从缓存或API获取所有播放记录
        const allRecords = await getAllPlayRecords();
        updatePlayRecords(allRecords);
      } catch (error) {
        console.error('获取播放记录失败:', error);
        setPlayRecords([]);
      } finally {
        setLoading(false);
      }
    };

    fetchPlayRecords();

    // 监听播放记录更新事件
    const unsubscribe = subscribeToDataUpdates(
      'playRecordsUpdated',
      (newRecords: Record<string, PlayRecord>) => {
        updatePlayRecords(newRecords);
      }
    );

    return unsubscribe;
  }, []);

  // 分组后的展示项（单条 / 合并卡），仅在记录变化时重算
  const displayItems = useMemo(
    () => buildDisplayItems(playRecords),
    [playRecords]
  );

  // 如果没有播放记录，则不渲染组件
  if (!loading && displayItems.length === 0) {
    return null;
  }

  // 计算播放进度百分比
  const getProgress = (record: PlayRecord) => {
    // 兼容历史脏数据：total_time 可能为 null / undefined / NaN（如 live 源写入失败前产生的记录）
    const total = Number(record.total_time) || 0;
    const played = Number(record.play_time) || 0;
    if (!Number.isFinite(total) || total <= 0) return 0;
    return Math.min((played / total) * 100, 100);
  };

  // 删除整部剧（合并卡）：删掉所有集记录，避免删掉一集后其余集刷新又冒出来
  const handleDeleteGroup = async (members: PanMember[]) => {
    await Promise.all(
      members.map((m) =>
        deletePlayRecord('pan', parseKey(m.key).id).catch(() => null)
      )
    );
    const keys = new Set(members.map((m) => m.key));
    setPlayRecords((prev) => prev.filter((r) => !keys.has(r.key)));
  };

  return (
    <section className={`mb-8 ${className || ''}`}>
      <div className='mb-4 flex items-center justify-between'>
        <h2 className='text-xl font-bold text-gray-800 dark:text-gray-200'>
          继续观看
        </h2>
        {!loading && displayItems.length > 0 && (
          <button
            className='text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            onClick={async () => {
              await clearAllPlayRecords();
              setPlayRecords([]);
            }}
          >
            清空
          </button>
        )}
      </div>
      <ScrollableRow>
        {loading
          ? // 加载状态显示灰色占位数据
            Array.from({ length: 6 }).map((_, index) => (
              <div
                key={index}
                className='min-w-[96px] w-24 sm:min-w-[180px] sm:w-44'
              >
                <div className='relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-gray-200 animate-pulse dark:bg-gray-800'>
                  <div className='absolute inset-0 bg-gray-300 dark:bg-gray-700'></div>
                </div>
                <div className='mt-2 h-4 bg-gray-200 rounded animate-pulse dark:bg-gray-800'></div>
                <div className='mt-1 h-3 bg-gray-200 rounded animate-pulse dark:bg-gray-800'></div>
              </div>
            ))
          : // 显示真实数据
            displayItems.map((item) => {
              if (item.kind === 'group') {
                const rep = item.representative.record;
                const repId = parseKey(rep.key).id;
                return (
                  <div
                    key={`group:${item.groupKey}`}
                    className='min-w-[96px] w-24 sm:min-w-[180px] sm:w-44'
                  >
                    <VideoCard
                      id={repId}
                      title={item.title}
                      poster={rep.cover}
                      year={rep.year}
                      source='pan'
                      source_name={rep.source_name}
                      progress={getProgress(rep)}
                      episodes={rep.total_episodes}
                      currentEpisode={item.representative.episode}
                      query={rep.search_title}
                      from='playrecord'
                      onDelete={() => {
                        void handleDeleteGroup(item.members);
                      }}
                      type={rep.total_episodes > 1 ? 'tv' : ''}
                    />
                  </div>
                );
              }

              const record = item.record;
              const { source, id } = parseKey(record.key);
              return (
                <div
                  key={record.key}
                  className='min-w-[96px] w-24 sm:min-w-[180px] sm:w-44'
                >
                  <VideoCard
                    id={id}
                    title={record.title}
                    poster={record.cover}
                    year={record.year}
                    source={source}
                    source_name={record.source_name}
                    progress={getProgress(record)}
                    episodes={record.total_episodes}
                    currentEpisode={record.index}
                    query={record.search_title}
                    from='playrecord'
                    onDelete={() =>
                      setPlayRecords((prev) =>
                        prev.filter((r) => r.key !== record.key)
                      )
                    }
                    type={record.total_episodes > 1 ? 'tv' : ''}
                  />
                </div>
              );
            })}
      </ScrollableRow>
    </section>
  );
}
