import {
  downloadWorkshopDependency,
  downloadWorkshopData,
  workshopDataUrls,
} from './workshop-dependencies';
import { workshopDependencyTemplate } from './workshop-template';
import { workshopPageFilter } from './workshop-page-filter';

export interface WorkshopResource {
  url: string;
  kind: 'html' | 'module' | 'data';
  classic?: string;
  source: string;
}

export class WorkshopResourceError extends Error {}

interface DependencyFile {
  resources: WorkshopResource[];
  plan: ReturnType<typeof workshopDependencyTemplate>;
  html?: string;
}

/** 原文件负责指纹和依赖发现。替换只作用于声明它的规则副本，再为实际执行内容生成摘要。 */
export function resourceForRule(file: DependencyFile, template: string): DependencyFile {
  if (!file.html || !template.includes('ajaxPrefilter')) return file;
  const [entry, ...data] = file.resources;
  const changed = workshopPageFilter(template, entry.url, file.html);
  if (changed === file.html) return file;
  const plan = workshopDependencyTemplate(changed, true, entry.url);
  if (plan.scripts.length !== file.plan.scripts.length)
    throw new WorkshopResourceError('依赖页面的脚本替换无法解析。');
  return { resources: [{ ...entry, source: plan.replacement }, ...data], plan };
}

export async function workshopScriptHash(source: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

/** 仅在作品单独授权后读取安装清单，不接受渲染结果或子帧提供的地址。复用时逐项校验原文件。 */
export async function loadWorkshopResources(
  urls: string[],
  signal: AbortSignal,
  expected?: readonly string[],
) {
  if (urls.length > 8 || (expected && urls.length !== expected.length))
    throw new WorkshopResourceError('工坊依赖清单有变更或超过限制。');
  const files = new Map<string, DependencyFile>();
  const fingerprints: string[] = [];
  let total = 0,
    dataCount = 0;
  for (const url of urls) {
    try {
      const text = await downloadWorkshopDependency(url, signal);
      const hash = await workshopScriptHash(text);
      if (expected && expected[fingerprints.length] !== hash)
        throw new WorkshopResourceError(
          '工坊依赖已变更。请先关闭外部脚本并保存，核对来源后再授权。',
        );
      if (signal.aborted) throw new DOMException('操作取消', 'AbortError');
      total += text.length;
      if (total > 4 * 1024 * 1024) throw new WorkshopResourceError('工坊依赖总长度超限。');
      const html = /\.html?$/i.test(url);
      const plan = workshopDependencyTemplate(text, html, url);
      if (html && /<script\b/i.test(text) && !plan.scripts.length)
        throw new WorkshopResourceError('依赖页面的交互脚本无法解析。');
      const resources: WorkshopResource[] = [
        { url, kind: html ? 'html' : 'module', source: plan.replacement, classic: plan.classic },
      ];
      if (html) {
        // 只从指纹一致的入口解析一次同站静态数据。数据不参与脚本编译，单个可选文件缺失不阻止主面板。
        const manifest = workshopDataUrls(url, text);
        const data = await Promise.all(
          manifest.map(async (address) => {
            // 每页清单已限制为八项，允许同一作品的多个页面共享两页额度。
            if (dataCount++ >= 16) return;
            try {
              const source = await downloadWorkshopData(address, manifest, signal);
              if (total + source.length > 4 * 1024 * 1024) return;
              total += source.length;
              return { url: address, kind: 'data' as const, source };
            } catch (error) {
              if (signal.aborted) throw error;
            }
          }),
        );
        for (const file of data) if (file) resources.push(file);
      }
      files.set(url, { resources, plan, html: html ? text : undefined });
      fingerprints.push(hash);
    } catch (error) {
      if (signal.aborted || error instanceof WorkshopResourceError) throw error;
      throw new WorkshopResourceError(
        '无法加载 ' + new URL(url).hostname + ' 的工坊依赖，请检查网络或关闭此项。',
      );
    }
  }
  return { files, fingerprints };
}
