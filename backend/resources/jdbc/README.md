# 部署预置 JDBC 驱动

把已下载的完整驱动 JAR 放在这个目录，例如 `ImpalaJDBC42-2.6.42.1076.jar`。
Cloudera 官方压缩包请先解压，使用完整的 `ImpalaJDBC42.jar`，保留版本号的文件名更便于辨认。
不要放 `LeanImpalaJDBC42.jar`、ZIP 或同一驱动的多个版本。

社区版不带任何 JAR：Cloudera 的驱动是厂商专有许可，不能随开源代码再分发。连 Impala 抽数不需要它
（后端走 impyla），需要时自行从官网下载后放进来，或在驱动管理页上传。

Hive、Spark 实时直查用的 Apache Hive JDBC 驱动（Apache-2.0）任何版本都不随包带：在驱动管理页一键下载
（Maven 官方仓库，SHA256 锁定），或自行下载后上传。

商业版随代码提供的是 [Cloudera 官方 2.6.42](https://www.cloudera.com/downloads/connectors/impala/jdbc/2-6-42.html)
完整包 `ImpalaJDBC42-2.6.42.1076.jar`，14,389,948 字节，驱动类
`com.cloudera.impala.jdbc.Driver`，SHA256：
`ca492b4ad303ea6f94a08214717e20b0b874bb3612c96d8274f8f4a145cbbe2b`。

该目录随后端镜像构建进入 `/app/resources/jdbc`。部署迁移后执行
`python -m modules.data_platform.jdbc_bundled`，scheduler 启动时也会执行一次。
服务端按上传相同的规则识别驱动类、版本、大小和 SHA256，再注册到统一驱动管理。
新部署自动启用默认包。注册完成后可在系统设置的驱动管理页查看、下载、替换或删除；
配置代理负责下发到各台 Cube。

初始化只在每种驱动第一次遇到预置包时处理。数据库里已有任何该驱动记录时保留原配置；
后续镜像更新、scheduler 重启或管理员删除驱动后都不会重新安装或覆盖。
驱动页显示默认版本与当前版本，默认身份按包的 SHA256 判断；上传同一官方包也识别为默认。
上传其它 Cloudera 版本后，默认包仍保留为固定选项；点击“使用默认驱动”直接从镜像资源恢复，
不访问外部下载站。已保存的 Cloudera 版本可反复切换，不需要重新上传；同一时刻只启用一份。
管理员删除当前驱动属于显式卸载，不会被页面加载或服务重启自动恢复，需要时可再选择默认。
修改代码提供的默认包时，须同步更新 `jdbc_bundled` 中锁定的 SHA256；仅把新包上传到平台
会更改当前选择，不会改变代码的默认版本。

JAR 注册到平台与 Cube 实例加载是两步。首次同步或更换驱动后，实例可能显示“待重启生效”；
通过驱动管理页的滚动重启生效。生产 Deploy 会等待本机代理同步，并仅重启尚未加载正确清单的
本机 Cube API / refresh worker；远端实例仍通过平台滚动重启管理。

`cube/jars` 是旧目录，当前部署不从那里读取驱动。
