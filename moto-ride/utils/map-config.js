// 腾讯位置服务（WebService API）配置。
//
// 用途：发布/改路线时「尽力」即时算真实道路曲线（骑行 bicycling 接口）。
//
// 【重要·真机现状】本小程序是 WorkBuddy 代开发账号，公众平台无法配置服务器域名，
// 真机上 wx.request 调 apis.map.qq.com 通常失败。因此真机主要靠「服务端每小时 OSRM
// 算路任务 + 详情页 2 秒轮询」显示曲线；本即时算路只是尽力加速：
//   - 开发者工具（关了 urlCheck）或将来配好域名时能即时出曲线；
//   - 真机请求失败时 planRoute 返回空，绝不写直线污染 route_path，
//     交给后台任务算真实曲线（关键点直线只在渲染层临时示意）。
//
// 若要让真机即时算路生效，需 WorkBuddy 服务商开通微信云函数或代配 request 域名
// （已发信申请，等回复）。到那时无需改业务代码，只需保证下面的 key 有效。
//
// 坐标系：wx.chooseLocation 返回 GCJ-02，腾讯地图 API 也是 GCJ-02，无需转换。
const ROUTE_KEY = 'TBCBZ-EHF67-VKAXB-PFGOG-UGXGK-Y6BI7'; // 腾讯位置服务 WebService key

// 骑行算路接口（服务端 WebService，小程序内 wx.request 调用）。
const DIRECTION_URL = 'https://apis.map.qq.com/ws/direction/v1/bicycling/';

module.exports = {
    ROUTE_KEY: ROUTE_KEY,
    DIRECTION_URL: DIRECTION_URL,
    // 是否已配置可用 key（未配置时上层直接降级直线，不发请求）。
    isConfigured() {
        return typeof ROUTE_KEY === 'string' && ROUTE_KEY.trim().length > 0;
    },
};
