// 反馈建议：类型 + 一段文字 + 可选联系方式，提交到云端 feedbacks 表。
// 内容为空时按钮置灰，不做「点了才报错」的交互。
const feedbackStore = require('../../utils/feedback-store');

const CATEGORY_OPTIONS = [
    { key: 'suggest', label: '功能建议' },
    { key: 'bug', label: '遇到问题' },
    { key: 'other', label: '其他' },
];

// 机型 / 系统 / 小程序版本：出问题时能定位是哪个环境，不采集任何个人信息。
function systemInfoText() {
    try {
        const device = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : {};
        const appBase = typeof wx.getAppBaseInfo === 'function' ? wx.getAppBaseInfo() : {};
        return [
            device.brand || '',
            device.model || '',
            device.system || '',
            appBase.platform || '',
            appBase.version ? 'v' + appBase.version : '',
        ].filter(Boolean).join(' / ');
    } catch (error) {
        return '';
    }
}

Page({
    data: {
        categories: CATEGORY_OPTIONS,
        category: 'suggest',
        content: '',
        contact: '',
        contentMax: feedbackStore.CONTENT_MAX,
        submitting: false,
        canSubmit: false,
    },

    async onLoad() {
        // 昵称一起带上，便于对应到具体摩友；失败就不带，不影响提交。
        try {
            const result = await getApp().ensureSession();
            const user = result && result.session ? result.session.user : null;
            if (user && user.name) this.userName = user.name;
        } catch (error) {
            this.userName = '';
        }
        this.systemInfo = systemInfoText();
    },

    onCategoryTap(event) {
        const key = event.currentTarget.dataset.key;
        if (!key || key === this.data.category) return;
        this.setData({ category: key });
    },

    onContentInput(event) {
        const content = event.detail.value || '';
        this.setData({
            content: content,
            canSubmit: content.trim() !== '' && !this.data.submitting,
        });
    },

    onContactInput(event) {
        this.setData({ contact: event.detail.value || '' });
    },

    async onSubmit() {
        if (this.data.submitting) return;
        const content = (this.data.content || '').trim();
        if (content === '') {
            wx.showToast({ title: '请先写下你的建议', icon: 'none' });
            return;
        }

        this.setData({ submitting: true, canSubmit: false });
        try {
            const result = await feedbackStore.submit({
                category: this.data.category,
                content: content,
                contact: this.data.contact,
                userName: this.userName || '',
                systemInfo: this.systemInfo || '',
            });
            if (result && result.error) {
                this.setData({ submitting: false, canSubmit: true });
                wx.showToast({
                    title: (result.error && result.error.message) || '提交失败，请稍后再试',
                    icon: 'none',
                });
                return;
            }
            this.setData({ submitting: false, content: '', contact: '', canSubmit: false });
            wx.showToast({ title: '已收到，谢谢！', icon: 'success' });
            setTimeout(() => {
                wx.navigateBack();
            }, 1200);
        } catch (error) {
            this.setData({ submitting: false, canSubmit: true });
            wx.showToast({ title: '提交失败，请稍后再试', icon: 'none' });
        }
    },
});
