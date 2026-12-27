---
id: zpd-space-next-issue
enabled: true
owner: space:ren-zhi-bian-jie-tan-suo-kong-jian-zpd-space
execution:
  kind: space_action
  slug: ren-zhi-bian-jie-tan-suo-kong-jian-zpd-space
  action: generateNextIssue
  args: {"force":false}
mode: task
schedule:
  kind: interval
  timezone: Asia/Shanghai
  at: 2026-01-01T17:30:00
  every: 72h
metadata:
  presentation_locale: zh-CN
---
Invoke the web artifact's published scheduled action and retain its run history.
